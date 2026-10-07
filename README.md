Attendance Management System

Overview

This repository contains a React frontend and an Express/MySQL backend for managing attendance, devices (ZKTeco), leaves, and reports.

Quick start (development)

1) Backend
- Ensure MySQL is running and create a database named `attendance_system` or update DB config in backend/.env
- Copy backend/.env.example to backend/.env and set values (DB_HOST, DB_USER, DB_PASS, DB_NAME, JWT_SECRET)
- Start backend dev server:
  cd backend
  npm run dev

Default backend listens on port 5001. Health: http://localhost:5001/api/health

2) Frontend
- Start frontend dev server:
  cd frontend
  npm run dev

Frontend default uses Vite; it will run on 5175 (or the next free port).

Seeding admin user

Run the seed script to create an initial admin user:
  cd backend
  npm run seed

Security notes

- Set a strong JWT_SECRET in backend/.env before deploying. The server warns when using the default secret.

Next steps and maintenance

- Run backend unit tests (pure rule / helper tests, no DB required):
  cd backend
  npm test
- Add CI to run lint and smoke tests
- Add automated smoke tests pointing at /api/health and main frontend routes
- Improve device sync, logging, and exports

Contact

This instance was worked on by Opencode AI and continued with Copilot assistance. For questions, open an issue in the repository.
