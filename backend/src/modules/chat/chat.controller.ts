import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { SendMessageDto } from './dto/send-message.dto';
import { StartConversationDto } from './dto/start-conversation.dto';
import { ConversationQueryDto } from './dto/conversation-query.dto';
import { DeleteChatAttachmentDto } from './dto/delete-attachment.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantRbacGuard } from '../../common/guards/tenant-rbac.guard';
import { RbacPermission } from '../../common/decorators/rbac.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('Live Chat & Messages')
@Controller()
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly chatGateway: ChatGateway,
  ) {}

  /**
   * 🛍️ 1. Customer: Start or resume live chat session
   */
  @Post('customer/chat/init')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Initialize or resume customer live chat conversation',
  })
  async initCustomerChat(
    @Body() dto: StartConversationDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    return this.chatService.initConversation(dto, user, user?.tenantId);
  }

  /**
   * 🛍️ 2. Customer: Get decrypted message history for storefront chat widget
   */
  @Get('customer/chat/conversations/:id/messages')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get decrypted message history for customer storefront widget',
  })
  async getCustomerChatHistory(
    @CurrentUser() user: AuthUser,
    @Param('id') conversationId: string,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    return this.chatService.getChatHistory(
      conversationId,
      'CUSTOMER',
      user.tenantId,
      user.id,
    );
  }

  /**
   * 🛍️ 3. Customer: Send message from storefront chat widget
   */
  @Post('customer/chat/conversations/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Send message from Customer storefront widget' })
  async sendCustomerMessage(
    @Param('id') conversationId: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const customerName = dto.senderName || user?.name || 'Customer';
    const result = await this.chatService.saveMessage(
      conversationId,
      dto,
      { id: user?.id, name: customerName, role: 'CUSTOMER' },
      user?.tenantId,
    );
    this.chatGateway.broadcastMessage(conversationId, result.data);
    return result;
  }

  /**
   * 🛍️ 3b. Customer: Upload chat attachment
   */
  @Post('customer/chat/upload')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: 'Upload an image or PDF for live chat' })
  async uploadCustomerChatFile(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    return this.chatService.uploadAttachment(
      file,
      user?.tenantId, user?.id,
    );
  }

  /**
   * 🛍️ 3c. Customer: Discard pending chat attachment (Cloudinary rollback)
   */
  @Delete('customer/chat/upload')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Delete a pending chat attachment from storage' })
  async deleteCustomerChatFile(@Body() dto: DeleteChatAttachmentDto, @CurrentUser() user: AuthUser) {
    return this.chatService.deleteAttachment(
      dto.publicIdOrUrl,
      dto.resourceType,
      user.tenantId, user.id,
    );
  }

  /**
   * 🛍️ 4. Customer: Mark conversation messages as read
   */
  @Patch('customer/chat/conversations/:id/read')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark customer conversation as read' })
  async markCustomerRead(
    @CurrentUser() user: AuthUser,
    @Param('id') conversationId: string,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    return this.chatService.markAsRead(
      conversationId,
      'CUSTOMER',
      user.tenantId,
      user.id,
    );
  }

  /**
   * 🏢 5. Owner/Staff: Get conversations list with decrypted last message previews
   */
  @Get('owner/chat/conversations')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'view')
  @ApiOperation({
    summary: 'Get owner conversations list with decrypted last messages',
  })
  async getOwnerConversations(
    @Query() query: ConversationQueryDto,
    @CurrentUser() user: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = user.tenantId;
    return this.chatService.getOwnerConversations(query, tenantId);
  }

  /**
   * 🏢 6. Owner/Staff: Get decrypted message history for a conversation
   */
  @Get('owner/chat/conversations/:id/messages')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'view')
  @ApiOperation({
    summary: 'Get decrypted message history for a conversation (Owner/Staff)',
  })
  async getOwnerChatHistory(
    @Param('id') conversationId: string,
    @CurrentUser() user: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = user.tenantId;
    return this.chatService.getChatHistory(conversationId, 'OWNER', tenantId);
  }

  /**
   * 🏢 7. Owner/Staff: Send reply message to conversation
   */
  @Post('owner/chat/conversations/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'update')
  @ApiOperation({ summary: 'Send reply message from Store Owner or Staff' })
  async sendOwnerMessage(
    @Param('id') conversationId: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = user.tenantId;
    const senderRole = user?.isOwner ? 'OWNER' : 'STAFF';
    const senderName =
      user?.name || (user?.isOwner ? 'Store Owner' : 'Store Staff');
    const result = await this.chatService.saveMessage(
      conversationId,
      dto,
      { id: user?.id, name: senderName, role: senderRole },
      tenantId,
    );
    this.chatGateway.broadcastMessage(conversationId, result.data);
    return result;
  }

  /**
   * 🏢 8. Owner/Staff: Mark conversation as read
   */
  @Patch('owner/chat/conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'update')
  @ApiOperation({ summary: 'Mark conversation as read by owner' })
  async markOwnerRead(
    @Param('id') conversationId: string,
    @CurrentUser() user: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = user.tenantId;
    return this.chatService.markAsRead(conversationId, 'OWNER', tenantId);
  }

  /**
   * 🏢 8b. Owner/Staff: Upload chat attachment
   */
  @Post('owner/chat/upload')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'update')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiOperation({
    summary: 'Upload an image or PDF for live chat (owner/staff)',
  })
  async uploadOwnerChatFile(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    return this.chatService.uploadAttachment(
      file,
      user?.tenantId, user?.id,
    );
  }

  /**
   * 🏢 8c. Owner/Staff: Discard pending chat attachment (Cloudinary rollback)
   */
  @Delete('owner/chat/upload')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'update')
  @ApiOperation({ summary: 'Delete a pending chat attachment from storage' })
  async deleteOwnerChatFile(@Body() dto: DeleteChatAttachmentDto, @CurrentUser() user: AuthUser) {
    return this.chatService.deleteAttachment(
      dto.publicIdOrUrl,
      dto.resourceType,
      user.tenantId, user.id,
    );
  }

  /**
   * 🏢 9. Owner/Staff: Update conversation status (active, resolved, archived)
   */
  @Patch('owner/chat/conversations/:id/status')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, TenantRbacGuard)
  @RbacPermission('customers', 'update')
  @ApiOperation({ summary: 'Update conversation status' })
  async updateOwnerConversationStatus(
    @Param('id') conversationId: string,
    @Body('status') status: string,
    @CurrentUser() user: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = user.tenantId;
    return this.chatService.updateStatus(conversationId, status, tenantId);
  }
}
