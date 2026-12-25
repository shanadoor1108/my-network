#!/command/with-contenv bashio
export HA_OPTIONS=/data/options.json
export DATA_DIR=/data
export HOST=0.0.0.0
export PORT=48099
exec node /app/server.js
