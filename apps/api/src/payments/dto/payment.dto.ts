import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { BillingCycle } from '@prisma/client';

export class InitializePaymentDto {
  @ApiProperty({ description: 'Business the subscription belongs to' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ description: 'Plan code from the seeded catalog (starter|growth|business)' })
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  planCode!: string;

  @ApiProperty({ enum: ['MONTHLY', 'ANNUAL'] })
  @IsIn(['MONTHLY', 'ANNUAL'])
  billingCycle!: BillingCycle;
}

export class VerifyPaymentDto {
  @ApiProperty({
    description:
      'Business the subscription belongs to. Optional — when omitted the ' +
      'business is resolved from the payment attempt (the Chapa return URL ' +
      'only carries tx_ref).',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  businessId?: string;

  @ApiProperty({ description: 'Transaction reference returned by payment initialization' })
  @IsString()
  @MinLength(4)
  @MaxLength(120)
  txRef!: string;
}
