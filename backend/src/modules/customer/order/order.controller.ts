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
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { OrderService } from './order.service';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  CurrentUser,
  type AuthUser,
} from '../../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../../../common/guards/optional-jwt-auth.guard';
import { Throttle } from '@nestjs/throttler';

@ApiTags('(Customer) Orders')
@ApiBearerAuth()
@Controller('customer/orders')
export class OrderController {
  constructor(private readonly orderService: OrderService) {}

  // Place a new order (requires authenticated customer login)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary: 'Create and place a new order from checkout (Login required)',
  })
  @ApiResponse({ status: 201, description: 'Order created successfully' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Customer login required',
  })
  @ApiResponse({ status: 400, description: 'Validation failed' })
  async createOrder(
    @Body() dto: CreateOrderDto,
    @Headers('x-session-token') guestSession: string,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const userId = user?.id || user?.sub;
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.createOrder(tenantId, userId, dto, guestSession);
  }

  // Retrieve previous order history for the authenticated customer
  @Get()
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get order history for authenticated customer' })
  @ApiResponse({ status: 200, description: 'Orders retrieved successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getCustomerOrders(
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('group') group?: string,
  ) {
    const userId = user?.id || user?.sub;
    if (!userId) {
      throw new UnauthorizedException(
        'Authentication required to view order history',
      );
    }
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.getCustomerOrders(userId, tenantId, {
      page: page !== undefined ? Number(page) : undefined,
      limit: limit !== undefined ? Number(limit) : undefined,
      group,
    });
  }

  @Post('track')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  track(
    @Body('number') number: string,
    @Body('phone') phone: string,
    @Headers('x-tenant-id') tenantId: string,
  ) {
    return this.orderService.track(number, phone, tenantId);
  }

  // Retrieve details and tracking timeline of a specific order
  @Get(':orderNumber')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get specific order details by order number' })
  @ApiResponse({
    status: 200,
    description: 'Order details retrieved successfully',
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async getOrderByNumber(
    @Param('orderNumber') orderNumber: string,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const tenantId = tenantHeader || user?.tenantId;
    const userId = user?.id || user?.sub;
    return this.orderService.getOrderByNumber(orderNumber, tenantId, userId);
  }

  // Customer self-cancel (before packed / shipped)
  @Patch(':orderNumber/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Cancel own order before it is packed or shipped' })
  @ApiResponse({ status: 200, description: 'Order cancelled successfully' })
  @ApiResponse({ status: 400, description: 'Order can no longer be cancelled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  async cancelOrder(
    @Param('orderNumber') orderNumber: string,
    @CurrentUser() user?: AuthUser,
    @Headers('x-tenant-id') tenantHeader?: string,
  ) {
    const userId = user?.id || user?.sub;
    if (!userId) {
      throw new UnauthorizedException('Please log in to cancel an order');
    }
    const tenantId = tenantHeader || user?.tenantId;
    return this.orderService.cancelOrder(orderNumber, userId, tenantId);
  }
}
