import { Module } from '@nestjs/common';
import { ProductsModule } from '../products.module';
import { InventoryModule } from '../../inventory/inventory.module';
import { BusinessModule } from '../../business/business.module';
import { ProductImportController } from './product-import.controller';
import { ProductImportService } from './product-import.service';

@Module({
  imports: [ProductsModule, InventoryModule, BusinessModule],
  controllers: [ProductImportController],
  providers: [ProductImportService],
})
export class ProductImportModule {}
