# Demo Environment Configuration

## Overview

The demo environment runs a separate instance of the platform with pre-seeded demo data. This allows potential customers to explore the platform without affecting production data.

## Database Configuration

### Docker Compose for Demo Database

```bash
# Start demo database
docker-compose -f infra/docker/compose.demo.yml up -d

# Stop demo database
docker-compose -f infra/docker/compose.demo.yml down
```

### Environment Variables

Create a `.env.demo` file with the following configuration:

```bash
# --- API ---
NODE_ENV=demo
PORT=4000
APP_VERSION=0.1.0-demo
DATABASE_URL=postgresql://arp:YOUR_PASSWORD@localhost:5434/adaptive_retail_demo?schema=public
READINESS_TIMEOUT_MS=3000
CORS_ORIGINS=https://demo.modernmanage.com,https://demo-api.modernmanage.com
APP_BASE_URL=https://demo.modernmanage.com

# --- Email ---
BREVO_API_KEY=your_brevo_api_key_here
BREVO_SENDER_EMAIL=noreply@demo.modernmanage.com
BREVO_SENDER_NAME=MODERNMANAGE Demo

# --- OpenAI ---
OPENAI_API_KEY=your_openai_api_key_here
OPENAI_MODEL=gpt-4
OPENAI_MAX_TOKENS=2000
OPENAI_TEMPERATURE=0.3

# --- Chapa (sandbox) ---
CHAPA_SECRET_KEY=your_chapa_sandbox_secret_key_here
CHAPA_BASE_URL=https://api.chapa.global
CHAPA_WEBHOOK_SECRET=
API_PUBLIC_URL=https://demo-api.modernmanage.com
APP_PUBLIC_URL=https://demo.modernmanage.com

# --- Demo database ---
POSTGRES_USER=arp
POSTGRES_PASSWORD=YOUR_DEMO_PASSWORD
POSTGRES_DB=adaptive_retail_demo
POSTGRES_PORT=5434

# --- Demo Seed Configuration ---
AUTO_SEED_DEMO=true
DEMO_RESET_SCHEDULE=daily
```

## Seeding Demo Data

### Manual Seed

```bash
cd Retail-Server/apps/api
NODE_ENV=demo node dist/platform-init/run-demo-seed.js
```

### Force Seed (bypass safety check)

```bash
FORCE_DEMO_SEED=true node dist/platform-init/run-demo-seed.js
```

## Demo Businesses Created

The seed script creates 4 demo businesses:

1. **Addis Grocery Demo** (demo.grocery@modernmanage.com)
   - Type: Grocery
   - Branches: Bole, Kazanchis, Megenagna
   - Products: Teff Flour, Berbere Spice, Olive Oil, Bread, Milk

2. **Habesha Fashion Demo** (demo.fashion@modernmanage.com)
   - Type: Fashion
   - Branches: Bole Main Store, Piassa Store
   - Products: Traditional Habesha Dress, Men's Shirt, Women's Blouse, Trousers, Scarf

3. **EthioMed Demo** (demo.pharmacy@modernmanage.com)
   - Type: Pharmacy
   - Branches: Bole, Kazanchis
   - Products: Paracetamol, Amoxicillin, Vitamin C, Cough Syrup, Antiseptic

4. **BeautyPlus Demo** (demo.cosmetics@modernmanage.com)
   - Type: Cosmetics
   - Branches: Bole, Piassa
   - Products: Lipstick, Foundation, Eyeshadow Palette, Moisturizer, Body Lotion

## Client Configuration

Set the following environment variable in the client `.env`:

```bash
VITE_DEMO_API_URL=https://demo-api.modernmanage.com
```

When this is set, the `/demo` route will automatically connect to the public demo API instead of using local IndexedDB.

## Deployment

### Demo API URL

- `https://demo-api.modernmanage.com` - Backend API
- `https://demo.modernmanage.com` - Frontend application

### Security Considerations

- Demo database is completely isolated from production
- Demo users have clearly identifiable email addresses (demo.*@modernmanage.com)
- Demo businesses have "Demo" in their name
- Demo mode requires NODE_ENV=demo or FORCE_DEMO_SEED=true to prevent accidental production seeding
