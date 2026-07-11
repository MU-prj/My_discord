# Nebula — comandi rapidi

.PHONY: dev-infra dev-server dev-web db-migrate test build prod prod-logs stop

## Sviluppo locale: avvia solo Postgres + MinIO in Docker
dev-infra:
	docker compose up -d db minio

## Backend in watch mode (richiede dev-infra attivo)
dev-server:
	cd server && npm run dev

## Frontend in watch mode
dev-web:
	cd web && npm run dev

## Crea/applica le migrazioni in sviluppo
db-migrate:
	cd server && npx prisma migrate dev

test:
	cd server && npm test
	cd web && npm test

build:
	cd server && npm run build
	cd web && npm run build

## Produzione: stack completo (richiede .env configurato)
prod:
	docker compose --profile prod up -d --build

prod-logs:
	docker compose --profile prod logs -f

stop:
	docker compose --profile prod down
