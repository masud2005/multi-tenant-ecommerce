import { Module } from '@nestjs/common';

import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './controllers/auth.controller';
import { AuthService } from './services/auth.service';
import { OtpService } from './services/otp.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailService } from '../../shared/mail/email-service';
import { AuthOtpController } from './controllers/otp.controller';
import { AuthPasswordController } from './controllers/password.controller';
import { PasswordService } from './services/password.service';
import { SessionService } from './services/session.service';

import { JwtStrategy } from '../../common/strategies/jwt.strategy';

@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('jwt.accessSecret') as string,
        signOptions: {
          expiresIn: configService.get<string>(
            'jwt.accessTokenExpiresIn',
          ) as JwtSignOptions['expiresIn'],
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController, AuthOtpController, AuthPasswordController],
  providers: [
    AuthService,
    OtpService,
    PasswordService,
    SessionService,
    EmailService,
    JwtStrategy,
  ],
  exports: [AuthService, SessionService, JwtModule],
})
export class AuthModule {}
