-- One schema and one user per service (ADR-017, TDD §2.3). Each user can reach only its own schema,
-- so no service can read another's tables.
--
-- LOCAL DEVELOPMENT ONLY: the passwords below are not secrets. For staging and production, create the
-- same schemas and users with long random passwords and require TLS (REQUIRE SSL); keep the passwords
-- in each service's DATABASE_URL on the host, never in the repo.
--
-- Runs once when the MySQL volume is first created. On an existing volume: pnpm db:services

CREATE DATABASE IF NOT EXISTS rally_identity CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_identity'@'%' IDENTIFIED BY 'rally-identity-dev';
GRANT ALL PRIVILEGES ON rally_identity.* TO 'rally_identity'@'%';

CREATE DATABASE IF NOT EXISTS rally_tenancy CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_tenancy'@'%' IDENTIFIED BY 'rally-tenancy-dev';
GRANT ALL PRIVILEGES ON rally_tenancy.* TO 'rally_tenancy'@'%';

CREATE DATABASE IF NOT EXISTS rally_leads CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_leads'@'%' IDENTIFIED BY 'rally-leads-dev';
GRANT ALL PRIVILEGES ON rally_leads.* TO 'rally_leads'@'%';

CREATE DATABASE IF NOT EXISTS rally_sales CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_sales'@'%' IDENTIFIED BY 'rally-sales-dev';
GRANT ALL PRIVILEGES ON rally_sales.* TO 'rally_sales'@'%';

CREATE DATABASE IF NOT EXISTS rally_events CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_events'@'%' IDENTIFIED BY 'rally-events-dev';
GRANT ALL PRIVILEGES ON rally_events.* TO 'rally_events'@'%';

CREATE DATABASE IF NOT EXISTS rally_logistics CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_logistics'@'%' IDENTIFIED BY 'rally-logistics-dev';
GRANT ALL PRIVILEGES ON rally_logistics.* TO 'rally_logistics'@'%';

CREATE DATABASE IF NOT EXISTS rally_money CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_money'@'%' IDENTIFIED BY 'rally-money-dev';
GRANT ALL PRIVILEGES ON rally_money.* TO 'rally_money'@'%';

CREATE DATABASE IF NOT EXISTS rally_comms CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_comms'@'%' IDENTIFIED BY 'rally-comms-dev';
GRANT ALL PRIVILEGES ON rally_comms.* TO 'rally_comms'@'%';

CREATE DATABASE IF NOT EXISTS rally_marketing CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_marketing'@'%' IDENTIFIED BY 'rally-marketing-dev';
GRANT ALL PRIVILEGES ON rally_marketing.* TO 'rally_marketing'@'%';

CREATE DATABASE IF NOT EXISTS rally_reports CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'rally_reports'@'%' IDENTIFIED BY 'rally-reports-dev';
GRANT ALL PRIVILEGES ON rally_reports.* TO 'rally_reports'@'%';

FLUSH PRIVILEGES;
