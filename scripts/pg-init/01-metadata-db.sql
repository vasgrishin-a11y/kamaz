-- Инициализация локальной песочницы (только при первом запуске контейнера).
-- В рабочей БД In.Plan ничего создавать не нужно — эту роль выдаёт администратор.
CREATE ROLE readonly_user LOGIN PASSWORD 'demo_readonly';
CREATE DATABASE pgs_app_metadata_db OWNER postgres;
