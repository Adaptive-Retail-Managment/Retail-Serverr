import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { BusinessModule } from '../business/business.module';
import { DatabaseModule } from '../database/prisma.module';

// Controllers
import { CategoryController } from './controllers/category.controller';
import { BrandController } from './controllers/brand.controller';
// import { UnitController } from './controllers/unit.controller';
import { ProductController } from './controllers/product.controller';
// import { PricingController } from './controllers/pricing.controller';
// import { AttributeController } from './controllers/attribute.controller';
// import { MediaController } from './controllers/media.controller';
// import { ImportController } from './controllers/import.controller';

// Services
import { CategoryService } from './services/category.service';
import { BrandService } from './services/brand.service';
// import { UnitService } from './services/unit.service';
import { ProductService } from './services/product.service';
import { CatalogReferenceService } from './services/catalog-reference.service';
// import { VariantService } from './services/variant.service';
// import { BarcodeService } from './services/barcode.service';
// import { PricingService } from './services/pricing.service';
// import { AttributeService } from './services/attribute.service';
// import { MediaService } from './services/media.service';
// import { ImportService } from './services/import.service';

// Guards (to be implemented in subsequent milestones)
// import { ProductAccessGuard } from './guards/product-access.guard';

@Module({
  imports: [IdentityModule, BusinessModule, DatabaseModule],
  controllers: [
    CategoryController,
    BrandController,
    // UnitController,
    ProductController,
    // PricingController,
    // AttributeController,
    // MediaController,
    // ImportController,
  ],
  providers: [
    CategoryService,
    BrandService,
    // UnitService,
    ProductService,
    CatalogReferenceService,
    // VariantService,
    // BarcodeService,
    // PricingService,
    // AttributeService,
    // MediaService,
    // ImportService,
    // ProductAccessGuard,
  ],
  exports: [
    CategoryService,
    BrandService,
    // UnitService,
    ProductService,
    CatalogReferenceService,
    // VariantService,
    // BarcodeService,
    // PricingService,
    // AttributeService,
    // MediaService,
  ],
})
export class ProductsModule {}
