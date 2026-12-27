#!/bin/sh
# Puts the demo database back to the last saved point. Touches only institute_os_demo.
docker exec institute-os-db-1 psql -q -U institute -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('institute_os_demo','institute_os_demo_snap')" -c "drop database if exists institute_os_demo" -c "create database institute_os_demo template institute_os_demo_snap" -c "alter database institute_os_demo set search_path = public, pg_catalog" >/dev/null
