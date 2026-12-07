import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { StoreRequest } from '../../../common/guards/store-domain.guard';
import { StoreService } from './store.service';
import {
  CreateProductAlertDto,
  SubscribeNewsletterDto,
} from './dto/store-engagement.dto';

@ApiTags('(Customer) Store Info')
@Controller('customer/store-info')
export class StoreController {
  constructor(private readonly storeService: StoreService) {}

  // 1. Public endpoint to retrieve store details, public contact info & working hours
  @Get()
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Get public store information, contact details, address, hours, and branding',
  })
  @ApiResponse({
    status: 200,
    description: 'Store public info retrieved successfully',
  })
  async getPublicStoreInfo(@Req() request: StoreRequest) {
    return this.storeService.getPublicStoreInfo(request.storeTenantId);
  }

  @Post('newsletter')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Subscribe to store newsletter' })
  async subscribeNewsletter(
    @Body() dto: SubscribeNewsletterDto,
    @Req() request: StoreRequest,
  ) {
    return this.storeService.subscribeNewsletter(request.storeTenantId, dto);
  }

  @Post('alerts')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a back-in-stock or price drop alert request',
  })
  async createProductAlert(
    @Body() dto: CreateProductAlertDto,
    @Req() request: StoreRequest,
  ) {
    return this.storeService.createProductAlert(request.storeTenantId, dto);
  }
}
