-- One schema and one role per service (ADR-017, TDD §2.3), all in the `rally` database. Each role
-- owns only its own schema and has no rights on the others, so no service can read another's tables.
--
-- LOCAL DEVELOPMENT ONLY: the passwords below are not secrets. For staging and production, create the
-- same schemas and roles with long random passwords and require TLS; keep the passwords in each
-- service's DATABASE_URL on the host, never in the repo.
--
-- Runs once when the Postgres volume is first created. On an existing volume: pnpm db:services

-- Nobody but the owner uses the public schema.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_identity') THEN
    CREATE ROLE rally_identity LOGIN PASSWORD 'rally-identity-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_identity AUTHORIZATION rally_identity;
ALTER ROLE rally_identity SET search_path = rally_identity;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_tenancy') THEN
    CREATE ROLE rally_tenancy LOGIN PASSWORD 'rally-tenancy-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_tenancy AUTHORIZATION rally_tenancy;
ALTER ROLE rally_tenancy SET search_path = rally_tenancy;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_leads') THEN
    CREATE ROLE rally_leads LOGIN PASSWORD 'rally-leads-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_leads AUTHORIZATION rally_leads;
ALTER ROLE rally_leads SET search_path = rally_leads;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_sales') THEN
    CREATE ROLE rally_sales LOGIN PASSWORD 'rally-sales-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_sales AUTHORIZATION rally_sales;
ALTER ROLE rally_sales SET search_path = rally_sales;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_events') THEN
    CREATE ROLE rally_events LOGIN PASSWORD 'rally-events-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_events AUTHORIZATION rally_events;
ALTER ROLE rally_events SET search_path = rally_events;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_logistics') THEN
    CREATE ROLE rally_logistics LOGIN PASSWORD 'rally-logistics-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_logistics AUTHORIZATION rally_logistics;
ALTER ROLE rally_logistics SET search_path = rally_logistics;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_money') THEN
    CREATE ROLE rally_money LOGIN PASSWORD 'rally-money-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_money AUTHORIZATION rally_money;
ALTER ROLE rally_money SET search_path = rally_money;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_comms') THEN
    CREATE ROLE rally_comms LOGIN PASSWORD 'rally-comms-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_comms AUTHORIZATION rally_comms;
ALTER ROLE rally_comms SET search_path = rally_comms;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_marketing') THEN
    CREATE ROLE rally_marketing LOGIN PASSWORD 'rally-marketing-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_marketing AUTHORIZATION rally_marketing;
ALTER ROLE rally_marketing SET search_path = rally_marketing;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rally_reports') THEN
    CREATE ROLE rally_reports LOGIN PASSWORD 'rally-reports-dev';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS rally_reports AUTHORIZATION rally_reports;
ALTER ROLE rally_reports SET search_path = rally_reports;

-- Every service role may connect, and may create schemas of its own: Drizzle's migrator runs
-- CREATE SCHEMA IF NOT EXISTS for its bookkeeping table, which Postgres checks even when the schema
-- exists. Reading another service's schema still fails: no USAGE is granted on it.
GRANT CONNECT, CREATE ON DATABASE rally TO rally_identity, rally_tenancy, rally_leads, rally_sales, rally_events, rally_logistics, rally_money, rally_comms, rally_marketing, rally_reports;
