#!/bin/bash
# Production Deployment Script for Industry-Specific Category and Brand Enforcement
# Migration: 20261230000747_add_industry_category_brand_enforcement

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration
MIGRATION_NAME="20261230000747_add_industry_category_brand_enforcement"
SCHEMA_PATH="apps/api/prisma/schema.prisma"
MIGRATIONS_PATH="apps/api/prisma/migrations"
BACKFILL_SCRIPT="$MIGRATIONS_PATH/MANUAL_backfill_category_brand_keys.sql"

echo -e "${YELLOW}=== Industry Enforcement Deployment ===${NC}"
echo "Migration: $MIGRATION_NAME"
echo ""

# Check prerequisites
echo -e "${YELLOW}Checking prerequisites...${NC}"

if [ -z "$DATABASE_URL" ]; then
    echo -e "${RED}ERROR: DATABASE_URL environment variable is not set${NC}"
    exit 1
fi

if [ ! -f "$SCHEMA_PATH" ]; then
    echo -e "${RED}ERROR: Schema file not found at $SCHEMA_PATH${NC}"
    exit 1
fi

if [ ! -f "$MIGRATIONS_PATH/$MIGRATION_NAME/migration.sql" ]; then
    echo -e "${RED}ERROR: Migration file not found${NC}"
    exit 1
fi

if [ ! -f "$BACKFILL_SCRIPT" ]; then
    echo -e "${RED}ERROR: Backfill script not found at $BACKFILL_SCRIPT${NC}"
    exit 1
fi

echo -e "${GREEN}✓ Prerequisites check passed${NC}"
echo ""

# Database backup (optional - requires pg_dump)
if command -v pg_dump &> /dev/null; then
    echo -e "${YELLOW}Creating database backup...${NC}"
    BACKUP_FILE="backup_$(date +%Y%m%d_%H%M%S).sql"
    pg_dump "$DATABASE_URL" > "$BACKUP_FILE"
    echo -e "${GREEN}✓ Backup created: $BACKUP_FILE${NC}"
    echo ""
else
    echo -e "${YELLOW}⚠ pg_dump not found - skipping backup${NC}"
    echo ""
fi

# Check migration status
echo -e "${YELLOW}Checking current migration status...${NC}"
npx prisma migrate status --schema "$SCHEMA_PATH"
echo ""

# Validate schema consistency
echo -e "${YELLOW}Validating schema consistency...${NC}"
if npx prisma migrate diff \
    --from-migrations "$MIGRATIONS_PATH" \
    --to-schema-datamodel "$SCHEMA_PATH" \
    --exit-code; then
    echo -e "${GREEN}✓ Schema is consistent with migrations${NC}"
else
    echo -e "${RED}ERROR: Schema drift detected. Generate a migration first.${NC}"
    exit 1
fi
echo ""

# Apply migration
echo -e "${YELLOW}Applying migration...${NC}"
npx prisma migrate deploy --schema "$SCHEMA_PATH"
echo -e "${GREEN}✓ Migration applied successfully${NC}"
echo ""

# Run backfill script
echo -e "${YELLOW}Running backfill script...${NC}"
if command -v psql &> /dev/null; then
    psql "$DATABASE_URL" -f "$BACKFILL_SCRIPT"
    echo -e "${GREEN}✓ Backfill completed${NC}"
else
    echo -e "${YELLOW}⚠ psql not found - you must run the backfill script manually${NC}"
    echo "Run: psql \$DATABASE_URL -f $BACKFILL_SCRIPT"
fi
echo ""

# Verification queries
echo -e "${YELLOW}Running verification queries...${NC}"
echo ""
echo "Checking IndustryCategory data:"
npx prisma db execute --stdin <<EOF
SELECT industry, COUNT(*) as category_count
FROM "IndustryCategory"
WHERE isActive = true
GROUP BY industry;
EOF
echo ""

echo "Checking categories with categoryKey:"
npx prisma db execute --stdin <<EOF
SELECT COUNT(*) as total,
       COUNT(categoryKey) as with_key,
       COUNT(*) - COUNT(categoryKey) as without_key
FROM "Category";
EOF
echo ""

echo "Checking brands with brandKey:"
npx prisma db execute --stdin <<EOF
SELECT COUNT(*) as total,
       COUNT(brandKey) as with_key,
       COUNT(*) - COUNT(brandKey) as without_key
FROM "Brand";
EOF
echo ""

echo -e "${GREEN}=== Deployment completed successfully ===${NC}"
echo ""
echo "Next steps:"
echo "1. Monitor application logs for errors"
echo "2. Test product creation with categories and brands"
echo "3. Review the deployment checklist"
echo "4. Complete the deployment checklist in docs/database/DEPLOYMENT_CHECKLIST_INDUSTRY_ENFORCEMENT.md"
