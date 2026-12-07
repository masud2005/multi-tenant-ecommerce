import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { ChatService } from './chat.service';
import { readTokenClaims, textField } from '../auth/utils/token.util';
import { RedisService } from '../../shared/redis/redis.service';

interface AuthenticatedSocket extends Socket {
  user?: {
    id?: string;
    email?: string;
    name?: string;
    role?: 'OWNER' | 'STAFF' | 'CUSTOMER';
    tenantId?: string;
  };
  tenantId?: string;
  activeConversationId?: string;
}

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ChatGateway.name);

  // In-Memory Presence Registry: TenantId -> Map<UserIdOrGuestId, { socketIds: Set<string>, role: string, name: string, email?: string }>
  private readonly onlineUsers = new Map<
    string,
    Map<
      string,
      { socketIds: Set<string>; role: string; name: string; email?: string }
    >
  >();

  // Conversation Presence Registry: RoomName -> Set<string> (userIds/socketIds)
  private readonly roomPresence = new Map<string, Set<string>>();

  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * 1. 🔐 কনেকশন হ্যান্ডলার: JWT টোকেন ও tenantId ভেরিফিকেশন + অনলাইন স্ট্যাটাস মার্ক
   */
  async handleConnection(client: AuthenticatedSocket) {
    try {
      const bearer = textField(client.handshake.headers, 'authorization');
      const token =
        textField(client.handshake.auth, 'token') ||
        (bearer ? bearer.replace(/^Bearer\s+/i, '') : undefined) ||
        textField(client.handshake.query, 'token');

      if (token) {
        try {
          const secret =
            this.configService.get<string>('jwt.accessSecret') ||
            this.configService.get<string>('app.jwtSecret');
          if (!secret) {
            client.disconnect();
            return;
          }
          const payload = readTokenClaims(
            await this.jwtService.verifyAsync(token, { secret }),
          );
          const userId = payload.sub || payload.id;
          const tenantId = payload.tenantId;
          if (!tenantId || !userId) {
            client.disconnect();
            return;
          }

          // Honour logout / session revocation exactly like the HTTP JWT strategy
          const rawClaims =
            this.jwtService.decode<{ iat?: number; sid?: string }>(token) || {};
          const logoutTime = await this.redisService.get(
            `user_logout:${userId}`,
          );
          if (
            logoutTime &&
            typeof rawClaims.iat === 'number' &&
            rawClaims.iat * 1000 < parseInt(logoutTime, 10)
          ) {
            client.disconnect();
            return;
          }
          if (
            rawClaims.sid &&
            (await this.redisService.get(`session_revoked:${rawClaims.sid}`))
          ) {
            client.disconnect();
            return;
          }

          // Role and tenant come from verified DB membership, not token claims
          const identity = await this.chatService.resolveSocketIdentity(
            userId,
            tenantId,
          );
          if (!identity) {
            client.disconnect();
            return;
          }
          client.user = {
            id: userId,
            email: identity.email || payload.email,
            name: identity.name || payload.name,
            role: identity.role,
            tenantId,
          };
          client.tenantId = tenantId;
          this.logger.log(
            `Authenticated client connected: ${client.user?.name} (${client.id})`,
          );

          if (client.user?.role === 'OWNER' || client.user?.role === 'STAFF') {
            await client.join(`admins_${client.tenantId}`);
            this.logger.log(
              `Staff/Owner client joined admins room: ${client.id}`,
            );
            // Broadcast live support presence to all storefront visitors
            client.to(`tenant_${client.tenantId}`).emit('presence_status', {
              role: 'OWNER',
              isOnline: true,
            });
          }
        } catch {
          client.disconnect();
          return;
        }
      } else {
        client.disconnect();
        return;
      }

      if (client.tenantId) {
        await client.join(`tenant_${client.tenantId}`);
      }

      // Track Presence (🟢 Online)
      this.trackUserOnline(client);
    } catch (error) {
      this.logger.error(
        `Socket connection error for client ${client.id}`,
        error,
      );
    }
  }

  /**
   * 2. 🔌 ডিসকানেকশন হ্যান্ডলার + অফলাইন স্ট্যাটাস ব্রডকাস্ট (⚪ Offline)
   */
  handleDisconnect(client: AuthenticatedSocket) {
    this.logger.log(`Client disconnected: ${client.id}`);
    try {
      this.trackUserOffline(client);

      // If staff/owner disconnected, check if any admin sockets remain in /chat namespace
      if (client.user?.role === 'OWNER' || client.user?.role === 'STAFF') {
        const adminRoom = client.nsp?.adapter?.rooms?.get(
          `admins_${client.tenantId}`,
        );
        const hasAdminsLeft = adminRoom ? adminRoom.size > 0 : false;
        if (!hasAdminsLeft) {
          client.to(`tenant_${client.tenantId}`).emit('presence_status', {
            role: 'OWNER',
            isOnline: false,
          });
        }
      }
    } catch (error) {
      this.logger.error(
        `Socket disconnect error for client ${client.id}`,
        error,
      );
    }
  }

  /**
   * 3. 🚪 নির্দিষ্ট চ্যাট রুমে যুক্ত হওয়া (Join Conversation Room) + Presence নোটিফাই
   */
  @SubscribeMessage('join_conversation')
  async handleJoinRoom(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (!data?.conversationId || typeof data.conversationId !== 'string') {
      return { success: false, message: 'conversationId is required' };
    }
    if (!client.user?.id || !client.tenantId) {
      return { success: false, message: 'Not authenticated' };
    }

    const roomName = `chat_${data.conversationId}`;
    try {
      await this.chatService.authorizeConversation(
        data.conversationId,
        client.tenantId,
        client.user.role ?? 'CUSTOMER',
        client.user.id,
      );
    } catch {
      return { success: false, message: 'Conversation not found' };
    }
    await client.join(roomName);
    client.activeConversationId = data.conversationId;

    // Add to room presence registry
    if (!this.roomPresence.has(roomName)) {
      this.roomPresence.set(roomName, new Set());
    }
    const userIdOrSocket = client.user?.id || client.id;
    this.roomPresence.get(roomName)!.add(userIdOrSocket);

    this.logger.log(`Client ${client.id} joined room: ${roomName}`);

    const clientRole = client.user?.role || 'CUSTOMER';

    // Broadcast Online Presence to the room (🟢 Online)
    client.to(roomName).emit('presence_status', {
      conversationId: data.conversationId,
      userId: client.user?.id || client.id,
      name:
        client.user?.name ||
        (clientRole === 'CUSTOMER' ? 'Customer' : 'Store Support'),
      role: clientRole,
      isOnline: true,
    });

    // If customer joined, notify admins so conversation inbox reflects online status
    if (clientRole === 'CUSTOMER') {
      client.to(`admins_${client.tenantId}`).emit('presence_status', {
        conversationId: data.conversationId,
        userId: client.user?.id || client.id,
        name: client.user?.name || 'Customer',
        role: 'CUSTOMER',
        isOnline: true,
      });
    }

    // Check if other party is online
    let isOtherPartyOnline = this.roomPresence.get(roomName)!.size > 1;
    if (clientRole === 'CUSTOMER') {
      const adminRoom = client.nsp?.adapter?.rooms?.get(
        `admins_${client.tenantId}`,
      );
      isOtherPartyOnline =
        isOtherPartyOnline || (adminRoom ? adminRoom.size > 0 : false);
    }

    return {
      success: true,
      room: roomName,
      isOtherPartyOnline,
      message: `Successfully joined ${roomName}`,
    };
  }

  /**
   * 4. 🚪 চ্যাট রুম থেকে বের হওয়া (Leave Conversation Room)
   */
  @SubscribeMessage('leave_conversation')
  async handleLeaveRoom(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (
      !data?.conversationId ||
      !client.rooms.has(`chat_${data.conversationId}`)
    )
      return;
    const roomName = `chat_${data.conversationId}`;
    await client.leave(roomName);

    // Remove from room presence
    if (this.roomPresence.has(roomName)) {
      const userIdOrSocket = client.user?.id || client.id;
      this.roomPresence.get(roomName)!.delete(userIdOrSocket);
    }

    const clientRole = client.user?.role || 'CUSTOMER';

    // Broadcast Offline Presence to the room (⚪ Offline)
    client.to(roomName).emit('presence_status', {
      conversationId: data.conversationId,
      userId: client.user?.id || client.id,
      name: client.user?.name || 'User',
      role: clientRole,
      isOnline: false,
    });

    if (clientRole === 'CUSTOMER') {
      client.to(`admins_${client.tenantId}`).emit('presence_status', {
        conversationId: data.conversationId,
        userId: client.user?.id || client.id,
        name: client.user?.name || 'Customer',
        role: 'CUSTOMER',
        isOnline: false,
      });
    }

    client.activeConversationId = undefined;
    this.logger.log(`Client ${client.id} left room: ${roomName}`);
    return { success: true, room: roomName };
  }

  /**
   * 5. 💬 রিয়েল-টাইম মেসেজ পাঠানো, ডাটাবেজে AES-256 এনক্রিপ্ট করে সেভ ও ব্রডকাস্ট করা
   */
  @SubscribeMessage('send_message')
  async handleSendMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody()
    data: {
      conversationId: string;
      text?: string;
      senderName?: string;
      attachments?: string[];
    },
  ) {
    try {
      const { conversationId, text, senderName, attachments } = data;
      const user = client.user;

      const senderRole =
        user?.role === 'OWNER'
          ? 'OWNER'
          : user?.role === 'STAFF'
            ? 'STAFF'
            : 'CUSTOMER';
      const resolvedName =
        senderName ||
        user?.name ||
        (senderRole === 'CUSTOMER' ? 'Customer' : 'Store Support');

      // 🔒 AES-256 এনক্রিপ্ট করে ডাটাবেজে সেভ এবং ডিক্রিপ্ট করা মেসেজ রেসপন্স তৈরি
      const response = await this.chatService.saveMessage(
        conversationId,
        { text, senderName: resolvedName, senderRole, attachments },
        { id: user?.id, name: resolvedName, role: senderRole },
        client.tenantId,
      );

      const messagePayload = response.data;
      this.broadcastMessage(conversationId, messagePayload);

      return { success: true, data: messagePayload };
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Failed to send message';
      this.logger.error('Failed to process socket message', error);
      return {
        success: false,
        message,
      };
    }
  }

  /**
   * Broadcast message to conversation room and admins
   */
  broadcastMessage(
    conversationId: string,
    messagePayload: { tenantId: string },
  ) {
    if (!this.server) return;
    const roomName = `chat_${conversationId}`;
    this.server.to(roomName).emit('new_message', messagePayload);
    this.server.to(roomName).emit('receive_message', messagePayload);
    this.server
      .to(`admins_${messagePayload.tenantId}`)
      .emit('new_message', messagePayload);
  }

  /**
   * 6. ✍️ টাইপিং ইন্ডিকেটর (Typing Start & Stop)
   */
  @SubscribeMessage('typing_start')
  handleTypingStart(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (
      !data?.conversationId ||
      !client.rooms.has(`chat_${data.conversationId}`)
    )
      return;
    const roomName = `chat_${data.conversationId}`;
    client.to(roomName).emit('user_typing', {
      userId: client.user?.id || client.id,
      name:
        client.user?.name ||
        (client.user?.role === 'CUSTOMER' ? 'Customer' : 'Store Support'),
      isTyping: true,
    });
  }

  @SubscribeMessage('typing_stop')
  handleTypingStop(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (
      !data?.conversationId ||
      !client.rooms.has(`chat_${data.conversationId}`)
    )
      return;
    const roomName = `chat_${data.conversationId}`;
    client.to(roomName).emit('user_typing', {
      userId: client.user?.id || client.id,
      name:
        client.user?.name ||
        (client.user?.role === 'CUSTOMER' ? 'Customer' : 'Store Support'),
      isTyping: false,
    });
  }

  /**
   * 7. 🟢 অনলাইন স্ট্যাটাস ইনকোয়ারি (Check Online Status)
   */
  @SubscribeMessage('check_presence')
  async handleCheckPresence(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (
      !data?.conversationId ||
      !client.rooms.has(`chat_${data.conversationId}`)
    )
      return { isOnline: false };
    const roomName = `chat_${data.conversationId}`;
    const presenceSet = this.roomPresence.get(roomName);
    const clientRole = client.user?.role || 'CUSTOMER';
    const isClientAdmin = clientRole === 'OWNER' || clientRole === 'STAFF';

    if (isClientAdmin) {
      // Admin is checking if the customer is online
      if (presenceSet && presenceSet.size > 1) {
        return { isOnline: true };
      }
      try {
        const conv = await this.chatService.getConversationCustomer(
          data.conversationId,
          client.tenantId,
        );
        if (conv) {
          const tenantId = client.tenantId || 'global';
          const tenantMap = this.onlineUsers.get(tenantId);
          if (tenantMap) {
            if (conv.customerId && tenantMap.has(conv.customerId)) {
              return { isOnline: true };
            }
            if (conv.customerEmail) {
              for (const [, userEntry] of tenantMap.entries()) {
                if (
                  userEntry.email &&
                  conv.customerEmail &&
                  userEntry.email.toLowerCase() ===
                    conv.customerEmail.toLowerCase()
                ) {
                  return { isOnline: true };
                }
              }
            }
          }
        }
      } catch {
        // Fallback
      }
      return { isOnline: false };
    } else {
      // Customer is checking if Store Support is online
      const adminRoom = client.nsp?.adapter?.rooms?.get(
        `admins_${client.tenantId}`,
      );
      const hasOnlineAdmin = adminRoom ? adminRoom.size > 0 : false;
      const inRoom = presenceSet ? presenceSet.size > 1 : false;
      return { isOnline: hasOnlineAdmin || inRoom };
    }
  }

  // --- Helpers for Presence Registry ---

  private trackUserOnline(client: AuthenticatedSocket) {
    const tenantId = client.tenantId || 'global';
    const userId = client.user?.id || client.id;
    const role = client.user?.role || 'CUSTOMER';
    const name =
      client.user?.name || (role === 'CUSTOMER' ? 'Customer' : 'Store Support');
    const email = client.user?.email;

    if (!this.onlineUsers.has(tenantId)) {
      this.onlineUsers.set(tenantId, new Map());
    }

    const tenantMap = this.onlineUsers.get(tenantId)!;
    if (!tenantMap.has(userId)) {
      tenantMap.set(userId, { socketIds: new Set(), role, name, email });
    }
    tenantMap.get(userId)!.socketIds.add(client.id);

    // this.server is already the /chat namespace (see @WebSocketGateway namespace)
    this.server.to(`admins_${tenantId}`).emit('tenant_presence', {
      userId,
      role,
      name,
      status: 'online',
    });
  }

  private trackUserOffline(client: AuthenticatedSocket) {
    const tenantId = client.tenantId || 'global';
    const userId = client.user?.id || client.id;

    if (this.onlineUsers.has(tenantId)) {
      const tenantMap = this.onlineUsers.get(tenantId)!;
      if (tenantMap.has(userId)) {
        const entry = tenantMap.get(userId)!;
        entry.socketIds.delete(client.id);

        if (entry.socketIds.size === 0) {
          tenantMap.delete(userId);
          this.server.to(`admins_${tenantId}`).emit('tenant_presence', {
            userId,
            role: entry.role,
            name: entry.name,
            status: 'offline',
          });
        }
      }
    }

    // Clean up room presence if client was in a conversation
    if (client.activeConversationId) {
      const roomName = `chat_${client.activeConversationId}`;
      if (this.roomPresence.has(roomName)) {
        this.roomPresence.get(roomName)!.delete(userId);
        client.to(roomName).emit('presence_status', {
          conversationId: client.activeConversationId,
          userId,
          role: client.user?.role || 'CUSTOMER',
          isOnline: false,
        });
        if ((client.user?.role || 'CUSTOMER') === 'CUSTOMER') {
          client.to(`admins_${client.tenantId}`).emit('presence_status', {
            conversationId: client.activeConversationId,
            userId,
            role: 'CUSTOMER',
            isOnline: false,
          });
        }
      }
    }
  }
}
