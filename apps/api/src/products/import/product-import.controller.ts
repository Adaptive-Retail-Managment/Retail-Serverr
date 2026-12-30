import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import { BranchAccessGuard } from '../../business/guards/branch-access.guard';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../business/decorators/require-permissions.decorator';
import { ProductImportService } from './product-import.service';
import { MAX_FILE_BYTES, MAX_ROWS, MAX_COLUMNS } from './import-parser';
import type { OpeningStockRequest, ValidateRequest } from './product-import.service';

interface AuthenticatedRequest {
  user: { userId: string; membershipId: string; businessId: string };
}

/**
 * Industry-adaptive product import.
 *
 * - parse/validate/execute require catalog.manage (owner-level catalog
 *   write permission — cashiers and viewers cannot import).
 * - opening-stock requires an inventory physical permission and branch
 *   access, and posts through StockLedgerService only.
 * - The business industry is resolved server-side; the file can never
 *   claim a different industry.
 */
@ApiTags('products-import')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/import')
@UseGuards(BusinessAccessGuard, PermissionGuard)
export class ProductImportController {
  constructor(private readonly imports: ProductImportService) {}

  @Post('parse')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload a .xlsx/.csv file and get columns + suggested mappings',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_BYTES, files: 1 },
    }),
  )
  async parse(
    @Param('businessId') businessId: string,
    @UploadedFile() file: { originalname: string; buffer: Buffer } | undefined,
    @Query('sheet') sheet?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('No file uploaded — send multipart field "file"');
    }
    return this.imports.parse(businessId, file, sheet || undefined);
  }

  @Post('validate')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate mapped rows against the business industry catalog' })
  validate(@Param('businessId') businessId: string, @Body() dto: ValidateRequest) {
    this.assertPayloadSize(dto);
    return this.imports.validate(businessId, dto);
  }

  @Post('execute')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Import validated products into the catalog' })
  execute(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: ValidateRequest & { idempotencyKey?: string },
  ) {
    this.assertPayloadSize(dto);
    return this.imports.execute(businessId, req.user.userId, dto);
  }

  @Post('branches/:branchId/opening-stock')
  @RequireAnyPermissions('inventory.manage', 'inventory.physical')
  @UseGuards(BranchAccessGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Post opening stock for imported SKUs via the stock ledger' })
  openingStock(
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: OpeningStockRequest,
  ) {
    if (!Array.isArray(dto.lines) || dto.lines.length === 0 || dto.lines.length > MAX_ROWS) {
      throw new BadRequestException('lines must be a non-empty array');
    }
    return this.imports.postOpeningStock(businessId, branchId, req.user.membershipId ?? null, dto);
  }

  @Get('template')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'Download an industry product-import template (.csv or .xlsx)' })
  async template(
    @Param('businessId') businessId: string,
    @Res()
    res: {
      setHeader(name: string, value: string): void;
      send(body: string | Buffer): void;
    },
    @Query('format') format?: string,
  ) {
    const fmt = format === 'xlsx' ? 'xlsx' : 'csv';
    const t = await this.imports.template(businessId, fmt);
    res.setHeader('Content-Type', t.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${t.fileName}"`);
    res.send(t.body);
  }

  private assertPayloadSize(dto: ValidateRequest) {
    if (!Array.isArray(dto.rows) || dto.rows.length === 0) {
      throw new BadRequestException('rows must be a non-empty array');
    }
    if (dto.rows.length > MAX_ROWS) {
      throw new BadRequestException(`Too many rows (max ${MAX_ROWS})`);
    }
    if (
      !Array.isArray(dto.columns) ||
      dto.columns.length === 0 ||
      dto.columns.length > MAX_COLUMNS
    ) {
      throw new BadRequestException(`columns must contain 1-${MAX_COLUMNS} entries`);
    }
  }
}
