import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsUUID } from 'class-validator';

/**
 * Request body for POST /ai/insights/ai-summary.
 * The frontend sends the branch it wants summarised; the controller
 * validates branch membership before querying sales data or calling OpenAI.
 */
export class InsightSummaryDto {
  @ApiProperty({
    description: 'Branch to summarise. Must be accessible to the requesting user.',
    example: '018e1234-5678-7abc-def0-123456789abc',
  })
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  branchId!: string;
}
