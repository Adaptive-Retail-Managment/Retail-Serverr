import { IsUUID } from 'class-validator';

export class InsightSummaryDto {
  @IsUUID()
  branchId!: string;
}
