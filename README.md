# FPGA Black Box – cloud backend and web app

Vehicle accident detector / event data recorder on a Nexys A7-100T FPGA, with an
ESP32-C3 network bridge, a Supabase backend and a React web app.

Full setup guide: coming with the web app. Master plan: [docs/FPGA_BlackBox_Cloud_Plan.md](docs/FPGA_BlackBox_Cloud_Plan.md).

## Database (step 1)

```
supabase/migrations/
  001_schema.sql     tables from plan section 8.2 + additions
  002_rls.sql        Row Level Security + column privileges
  003_realtime.sql   Realtime on telemetry, events, commands, devices, device_config
  004_retention.sql  delete telemetry older than 14 days (pg_cron, nightly)
  005_functions.sql  database functions used by device-api and the web app
supabase/tests/database.test.sql   pgTAP tests (run: supabase test db)
```
