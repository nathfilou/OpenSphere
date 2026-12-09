# OpenSphere — Jalon 1

Ce jalon livre :
- Schémas PostgreSQL (coordination + contenu)
- Contrats OSNP v1.0 validés par AJV
- Gestionnaire central Fastify : register, heartbeat, task/pick, task/result
- Gestion des tâches : leases PostgreSQL, `SKIP LOCKED`, expiration
- Agent Node.js minimal pour valider la boucle complète

## Démarrage

```bash
docker compose up -d            # postgres + opensearch
cd central
cp .env.example .env
npm install
npm run migrate
npm run dev                     # central sur :8080

# autre terminal
cd ../agents/node
npm install
npm run dev                     # agent : s'enregistre, heartbeat, pick, fetch