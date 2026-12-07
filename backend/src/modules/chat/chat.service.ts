import { Prisma } from '../../../prisma/generated/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { StorageService } from '../../shared/storage/storage.service';
import {
  encryptMessage,
  decryptMessage,
} from '../../common/helpers/crypto.helper';
import { SendMessageDto } from './dto/send-message.dto';
import { StartConversationDto } from './dto/start-conversation.dto';
import { ConversationQueryDto } from './dto/conversation-query.dto';
import { ResponseHelper } from '../../common/helpers/response.helper';

export interface DecryptedChatMessage {
  id: string;
  conversationId: string;
  tenantId: string;
  senderId?: string | null;
  senderRole: string;
  senderName: string;
  text: string;
  attachments: string[];
  isRead: boolean;
  createdAt: Date;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly storageService: StorageService,
  ) {}

  /**
   * Upload a chat attachment (image or small file) to cloud storage
   */
  async uploadAttachment(
    file: Express.Multer.File,
    tenantId?: string,
    userId?: string,
  ) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    if (!userId) throw new BadRequestException('Chat user required');
    const maxBytes = 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new BadRequestException('File must be under 5 MB');
    }

    const allowed = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
    ];
    if (!allowed.includes(file.mimetype)) {
      throw new BadRequestException(
        'Only images (JPG, PNG, WebP, GIF) or PDF are allowed',
      );
    }

    const resolvedTenantId = this.resolveTenantId(tenantId);
    const upload = await this.storageService.uploadFile(file, {
      folder: `tenants/${resolvedTenantId}/chat/${userId}`,
      resourceType: file.mimetype === 'application/pdf' ? 'raw' : 'image',
      tags: ['chat', resolvedTenantId],
    });

    const resourceType = file.mimetype === 'application/pdf' ? 'raw' : 'image';

    return ResponseHelper.success(
      {
        url: upload.url,
        publicId: upload.publicId,
        name: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        resourceType,
      },
      'Attachment uploaded',
    );
  }

  /**
   * Discard a pending chat attachment from Cloudinary (rollback before send).
   */
  async deleteAttachment(
    publicIdOrUrl: string,
    resourceType?: 'image' | 'raw' | 'video',
    tenantId?: string,
    userId?: string,
  ) {
    if (!publicIdOrUrl?.trim()) {
      throw new BadRequestException('publicIdOrUrl is required');
    }

    const id = this.storageService.extractPublicId(publicIdOrUrl.trim());
    if (
      !tenantId ||
      !userId ||
      !id.startsWith(`tenants/${tenantId}/chat/${userId}/`)
    ) {
      throw new NotFoundException('Attachment not found');
    }
    const inferred =
      resourceType ||
      this.storageService.inferResourceType(publicIdOrUrl) ||
      'image';

    await this.storageService.deleteFile(publicIdOrUrl.trim(), inferred);

    return ResponseHelper.success(null, 'Attachment discarded');
  }

  // Helper to resolve active tenant ID
  private resolveTenantId(tenantId?: string): string {
    if (!tenantId) throw new NotFoundException('Store context is required');
    return tenantId;
  }

  /**
   * 🔒 Save Message: Encrypts message text with AES-256-CBC and persists to database
   */
  async authorizeConversation(
    id: string,
    tenantId: string | undefined,
    role: string,
    userId?: string,
  ) {
    if (!tenantId || (role === 'CUSTOMER' && !userId))
      throw new NotFoundException('Conversation not found');
    const conversation = await this.prisma.conversation.findFirst({
      where: {
        id,
        tenantId,
        ...(role === 'CUSTOMER' ? { customer: { userId } } : {}),
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  async saveMessage(
    conversationId: string,
    dto: SendMessageDto,
    sender: { id?: string; name: string; role: 'CUSTOMER' | 'OWNER' | 'STAFF' },
    tenantId?: string,
  ) {
    const conversation = await this.authorizeConversation(
      conversationId,
      tenantId,
      sender.role,
      sender.id,
    );

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    const resolvedTenantId =
      conversation.tenantId || this.resolveTenantId(tenantId);
    const senderRole = sender.role;
    const senderName =
      dto.senderName ||
      sender.name ||
      (senderRole === 'CUSTOMER' ? 'Customer' : 'Store Support');
    const attachments = Array.isArray(dto.attachments)
      ? dto.attachments
          .filter((u) => typeof u === 'string' && u.trim().length > 0)
          .slice(0, 4)
      : [];
    const plainText = (dto.text || '').trim();

    if (!plainText && attachments.length === 0) {
      throw new BadRequestException('Message text or attachment is required');
    }

    const textToStore = plainText || (attachments.length ? '[Attachment]' : '');

    // 🔒 Encrypt message text using AES-256-CBC with random IV
    const { encryptedText, iv } = encryptMessage(textToStore);

    // Save encrypted message record to database
    const message = await this.prisma.chatMessage.create({
      data: {
        conversationId,
        tenantId: resolvedTenantId,
        senderId: sender.id || null,
        senderRole,
        senderName,
        encryptedText,
        iv,
        attachments,
        isRead: false,
      },
    });

    // Update conversation metadata & unread counters
    const isCustomerSender = senderRole === 'CUSTOMER';
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: new Date(),
        status:
          conversation.status === 'resolved' ? 'active' : conversation.status,
        ...(isCustomerSender
          ? { unreadByOwner: { increment: 1 } }
          : { unreadByCustomer: { increment: 1 } }),
      },
    });

    // If message is from customer, notify store owner & staff (In-App)
    if (isCustomerSender) {
      void this.dispatchChatNotification(
        resolvedTenantId,
        conversationId,
        senderName,
        plainText || 'Sent an attachment',
      );
    }

    const decryptedResponse: DecryptedChatMessage = {
      id: message.id,
      conversationId: message.conversationId,
      tenantId: message.tenantId,
      senderId: message.senderId,
      senderRole: message.senderRole,
      senderName: message.senderName,
      text: textToStore,
      attachments: message.attachments || [],
      isRead: message.isRead,
      createdAt: message.createdAt,
    };

    return ResponseHelper.created(
      decryptedResponse,
      'Message sent successfully',
    );
  }

  /**
   * 🔓 Get Chat History: Fetches and decrypts all previous messages for a conversation
   */
  async getChatHistory(
    conversationId: string,
    viewerRole: 'OWNER' | 'CUSTOMER' = 'OWNER',
    tenantId?: string,
    userId?: string,
  ) {
    await this.authorizeConversation(
      conversationId,
      tenantId,
      viewerRole,
      userId,
    );
    if (!tenantId) throw new NotFoundException('Store context is required');
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    // 🔓 Decrypt each message for frontend display
    const decryptedMessages: DecryptedChatMessage[] = conversation.messages.map(
      (msg) => {
        const text = decryptMessage(msg.encryptedText, msg.iv);
        return {
          id: msg.id,
          conversationId: msg.conversationId,
          tenantId: msg.tenantId,
          senderId: msg.senderId,
          senderRole: msg.senderRole,
          senderName: msg.senderName,
          text,
          attachments: msg.attachments || [],
          isRead: msg.isRead,
          createdAt: msg.createdAt,
        };
      },
    );

    // Mark messages as read based on viewer role
    void (async () => {
      try {
        if (viewerRole === 'OWNER' && conversation.unreadByOwner > 0) {
          await this.prisma.conversation.update({
            where: { id: conversationId },
            data: { unreadByOwner: 0 },
          });
          await this.prisma.chatMessage.updateMany({
            where: { conversationId, senderRole: 'CUSTOMER', isRead: false },
            data: { isRead: true },
          });
        } else if (
          viewerRole === 'CUSTOMER' &&
          conversation.unreadByCustomer > 0
        ) {
          await this.prisma.conversation.update({
            where: { id: conversationId },
            data: { unreadByCustomer: 0 },
          });
          await this.prisma.chatMessage.updateMany({
            where: {
              conversationId,
              senderRole: { in: ['OWNER', 'STAFF'] },
              isRead: false,
            },
            data: { isRead: true },
          });
        }
      } catch (err) {
        this.logger.error(
          'Failed to mark conversation read in background',
          err,
        );
      }
    })();

    return ResponseHelper.success(
      {
        conversation: {
          id: conversation.id,
          customerName: conversation.customerName,
          customerEmail: conversation.customerEmail,
          customerPhone: conversation.customerPhone,
          status: conversation.status,
          unreadByOwner:
            viewerRole === 'OWNER' ? 0 : conversation.unreadByOwner,
          unreadByCustomer:
            viewerRole === 'CUSTOMER' ? 0 : conversation.unreadByCustomer,
          lastMessageAt: conversation.lastMessageAt,
          createdAt: conversation.createdAt,
        },
        messages: decryptedMessages,
      },
      'Chat history retrieved and decrypted successfully',
    );
  }

  /**
   * 🛍️ Start or resume customer live chat conversation
   */
  async initConversation(
    dto: StartConversationDto,
    user?: AuthUser,
    tenantHeader?: string,
  ) {
    const resolvedTenantId = this.resolveTenantId(
      tenantHeader || user?.tenantId,
    );

    if (!user?.id) throw new BadRequestException('Chat user required');
    if (dto.conversationId) {
      const existing = await this.authorizeConversation(
        dto.conversationId,
        resolvedTenantId,
        'CUSTOMER',
        user.id,
      );
      return ResponseHelper.success(existing, 'Conversation session resumed');
    }

    // 2. Try to find customer profile
    let customerProfile = null;
    if (user?.id) {
      customerProfile = await this.prisma.customerProfile.findFirst({
        where: { userId: user.id, tenantId: resolvedTenantId, deletedAt: null },
      });
    }

    const email =
      dto.customerEmail || customerProfile?.email || user?.email || null;
    if (!customerProfile)
      throw new BadRequestException('Customer profile required');

    // 3. Find existing active conversation for this customer
    let existingActive = null;
    if (customerProfile) {
      existingActive = await this.prisma.conversation.findFirst({
        where: {
          tenantId: resolvedTenantId,
          customerId: customerProfile.id,
          status: 'active',
        },
        orderBy: { lastMessageAt: 'desc' },
      });
    }

    if (existingActive) {
      return ResponseHelper.success(
        existingActive,
        'Active conversation resumed',
      );
    }

    // 4. Create new conversation
    const name =
      dto.customerName ||
      customerProfile?.name ||
      user?.name ||
      (email ? email.split('@')[0] : 'Guest Customer');
    const phone =
      dto.customerPhone || customerProfile?.phone || user?.phone || null;

    const conversation = await this.prisma.conversation.create({
      data: {
        tenantId: resolvedTenantId,
        customerId: customerProfile?.id || null,
        customerName: name,
        customerEmail: email,
        customerPhone: phone,
        status: 'active',
        lastMessageAt: new Date(),
      },
    });

    // 5. If initial message was provided, save it as first message
    if (dto.initialMessage?.trim()) {
      await this.saveMessage(
        conversation.id,
        { text: dto.initialMessage.trim() },
        { id: user?.id, name, role: 'CUSTOMER' },
        resolvedTenantId,
      );
    }

    return ResponseHelper.created(
      conversation,
      'Chat session initialized successfully',
    );
  }

  /**
   * 🏢 Get Owner conversations list with decrypted last message previews & pagination
   */
  async getOwnerConversations(query: ConversationQueryDto, tenantId?: string) {
    const resolvedTenantId = this.resolveTenantId(tenantId);
    const { status, search, page = 1, limit = 20 } = query;
    const skip = (page - 1) * limit;

    const where: Prisma.ConversationWhereInput = {
      tenantId: resolvedTenantId,
    };

    if (status && status !== 'all') {
      where.status = status;
    }

    if (search?.trim()) {
      const q = search.trim();
      where.OR = [
        { customerName: { contains: q, mode: 'insensitive' } },
        { customerEmail: { contains: q, mode: 'insensitive' } },
        { customerPhone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, conversations, totalUnread] = await Promise.all([
      this.prisma.conversation.count({ where }),
      this.prisma.conversation.findMany({
        where,
        include: {
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { lastMessageAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.conversation.count({
        where: {
          tenantId: resolvedTenantId,
          unreadByOwner: { gt: 0 },
        },
      }),
    ]);

    const formatted = conversations.map((conv) => {
      const lastMsg = conv.messages[0];
      let lastMessagePreview: string | undefined = undefined;
      let lastMessageSenderRole: string | null = null;

      if (lastMsg) {
        lastMessageSenderRole = lastMsg.senderRole;
        try {
          const decrypted = decryptMessage(lastMsg.encryptedText, lastMsg.iv);
          if (decrypted && decrypted !== '[Attachment]') {
            lastMessagePreview = decrypted;
          } else if (lastMsg.attachments?.length) {
            lastMessagePreview = '📎 Attachment';
          } else {
            lastMessagePreview = decrypted;
          }
        } catch {
          lastMessagePreview = lastMsg.attachments?.length
            ? '📎 Attachment'
            : 'Encrypted message';
        }
      }

      return {
        id: conv.id,
        tenantId: conv.tenantId,
        customerId: conv.customerId,
        customerName: conv.customerName,
        customerEmail: conv.customerEmail,
        customerPhone: conv.customerPhone,
        status: conv.status,
        unreadByOwner: conv.unreadByOwner,
        unreadByCustomer: conv.unreadByCustomer,
        lastMessageAt: conv.lastMessageAt.toISOString(),
        lastMessagePreview,
        lastMessageSenderRole,
        createdAt: conv.createdAt.toISOString(),
      };
    });

    const meta = {
      ...ResponseHelper.buildPaginationMeta(total, page, limit),
      totalUnread,
    };

    return ResponseHelper.paginated(
      formatted,
      meta,
      'Conversations retrieved successfully',
    );
  }

  /**
   * 👁️ Mark conversation messages as read
   */
  async markAsRead(
    conversationId: string,
    viewerRole: 'OWNER' | 'CUSTOMER',
    tenantId?: string,
    userId?: string,
  ) {
    await this.authorizeConversation(
      conversationId,
      tenantId,
      viewerRole,
      userId,
    );
    if (!tenantId) throw new NotFoundException('Store context is required');
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
    });

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    if (viewerRole === 'OWNER') {
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: { unreadByOwner: 0 },
      });
      await this.prisma.chatMessage.updateMany({
        where: { conversationId, senderRole: 'CUSTOMER', isRead: false },
        data: { isRead: true },
      });
    } else {
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: { unreadByCustomer: 0 },
      });
      await this.prisma.chatMessage.updateMany({
        where: {
          conversationId,
          senderRole: { in: ['OWNER', 'STAFF'] },
          isRead: false,
        },
        data: { isRead: true },
      });
    }

    return ResponseHelper.success(null, 'Conversation marked as read');
  }

  /**
   * 🔄 Update conversation status (active, resolved, archived)
   */
  async updateStatus(
    conversationId: string,
    status: string,
    tenantId?: string,
  ) {
    if (!tenantId) throw new NotFoundException('Store context is required');
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
    });

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status },
    });

    return ResponseHelper.success(
      updated,
      'Conversation status updated successfully',
    );
  }

  /**
   * Internal helper: Dispatch In-App Notification for incoming customer chat message
   */
  private async dispatchChatNotification(
    tenantId: string,
    conversationId: string,
    senderName: string,
    messageText: string,
  ) {
    try {
      const truncated =
        messageText.length > 60
          ? `${messageText.slice(0, 57)}...`
          : messageText;

      const staffWithUsers = await this.prisma.tenantMember.findMany({
        where: {
          tenantId,
          deletedAt: null,
          status: 'active',
        },
        include: { user: true },
      });
      for (const member of staffWithUsers) {
        if (!member.userId) continue;
        await this.notificationService.sendFromTemplate({
          tenantId,
          key: 'NEW_SUPPORT_MESSAGE',
          userId: member.userId,
          emailTo: member.user?.email,
          type: 'SYSTEM',
          link: `/admin/messages?id=${conversationId}`,
          vars: {
            customer_name: senderName,
            message_preview: truncated,
          },
        });
      }
    } catch (err) {
      this.logger.error('Failed to dispatch chat notification', err);
    }
  }

  /**
   * Resolve the socket identity from the database instead of trusting the
   * role claim inside the token. Returns null when the user has no verified
   * relationship with the tenant.
   */
  async resolveSocketIdentity(
    userId: string,
    tenantId: string,
  ): Promise<{
    role: 'OWNER' | 'STAFF' | 'CUSTOMER';
    name?: string;
    email?: string;
  } | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, status: true, name: true, email: true },
    });
    if (!user || user.status !== 'ACTIVE') return null;

    if (user.role === 'CUSTOMER') {
      const profile = await this.prisma.customerProfile.findFirst({
        where: { userId, tenantId, deletedAt: null },
        select: { id: true, isActive: true },
      });
      if (!profile || profile.isActive === false) return null;
      return {
        role: 'CUSTOMER',
        name: user.name ?? undefined,
        email: user.email ?? undefined,
      };
    }

    const membership = await this.prisma.tenantMember.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { isOwner: true, status: true, deletedAt: true },
    });
    const activeMember =
      membership && membership.status === 'active' && !membership.deletedAt;
    if (user.role === 'OWNER' || (activeMember && membership?.isOwner)) {
      if (user.role !== 'OWNER' && !activeMember) return null;
      return {
        role: 'OWNER',
        name: user.name ?? undefined,
        email: user.email ?? undefined,
      };
    }
    if (activeMember) {
      return {
        role: 'STAFF',
        name: user.name ?? undefined,
        email: user.email ?? undefined,
      };
    }
    return null;
  }

  /**
   * Helper to fetch conversation customer identifiers for presence tracking
   */
  async getConversationCustomer(conversationId: string, tenantId?: string) {
    if (!tenantId) return null;
    try {
      return await this.prisma.conversation.findFirst({
        where: { id: conversationId, tenantId },
        select: { customerId: true, customerEmail: true },
      });
    } catch {
      return null;
    }
  }
}
