import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { OrderService } from './order.service';
import {
  OrderQueryDto,
  PaymentQueryDto,
  UpdateOrderStatusDto,
  AddOrderNoteDto,
  RefundOrderDto,
} from './dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../../../common/decorators/current-user.decorator';
import { UserRole } from '../../../../prisma/generated/client';

@ApiTags('(Owner) Orders')
@Controller('owner/orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.OWNER)
export class OrderController {
  constructor(private readonly orderService: OrderService) {}

  // Get all store orders with search, filters, pagination, and status counters
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all store orders with metrics and filtering' })
  @ApiResponse({ status: 200, description: 'Orders retrieved successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - Staff role required' })
  async getOrders(
    @Query() query: OrderQueryDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.getOrders(query, tenantId);
  }

  // Paginated payment records (MFS payments, COD collections, refunds) with summary totals
  @Get('payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List payment records with server-side filters and summary totals',
  })
  @ApiResponse({ status: 200, description: 'Payments retrieved successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getPayments(
    @Query() query: PaymentQueryDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.getPayments(query, tenantId);
  }

  // Get full details of a specific order by ID or order number
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get single order details by id or order number' })
  @ApiResponse({
    status: 200,
    description: 'Order details retrieved successfully',
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async getOrderById(
    @Param('id') id: string,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.getOrderById(id, tenantId);
  }

  // Update order status, courier provider, and tracking number
  @Patch(':id/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update order status, fulfillment, and courier tracking',
  })
  @ApiResponse({
    status: 200,
    description: 'Order status updated successfully',
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async updateOrderStatus(
    @Param('id') id: string,
    @Body() dto: UpdateOrderStatusDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.updateOrderStatus(id, dto, tenantId, user);
  }

  // Add an internal or customer-visible note to the order
  @Post(':id/notes')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a note to the order' })
  @ApiResponse({ status: 201, description: 'Order note created successfully' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async addOrderNote(
    @Param('id') id: string,
    @Body() dto: AddOrderNoteDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.addOrderNote(id, dto, tenantId, user);
  }

  // Verify or reject customer manual bKash or Nagad payment
  @Patch(':id/verify-payment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify or reject manual bKash/Nagad payment' })
  @ApiResponse({
    status: 200,
    description: 'Payment verification status updated successfully',
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async verifyPayment(
    @Param('id') id: string,
    @Body() dto: { approved: boolean; note?: string },
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.verifyManualPayment(
      id,
      dto.approved,
      dto.note,
      tenantId,
      user,
    );
  }

  // Record manual refund (owner pays customer via bKash/Nagad outside the app)
  @Post(':id/refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Record a manual refund amount on an order (no payment gateway)',
  })
  @ApiResponse({ status: 200, description: 'Refund recorded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid refund amount' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async refundOrder(
    @Param('id') id: string,
    @Body() dto: RefundOrderDto,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.refundOrder(id, dto, tenantId, user);
  }
}
