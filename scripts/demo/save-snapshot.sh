#!/bin/sh
# Saves the demo database as it is now, so restore-snapshot.sh can bring it back. Touches only the demo's two databases.
docker exec institute-os-db-1 psql -q -U institute -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('institute_os_demo','institute_os_demo_snap')" -c "drop database if exists institute_os_demo_snap" -c "create database institute_os_demo_snap template institute_os_demo" >/dev/null
