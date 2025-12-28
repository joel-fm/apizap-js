#!/bin/bash
curl -s -X POST http://localhost:3000/task \
  -H "Content-Type: application/json" \
  -d '{"device_id":"device_001","action":"send_message","payload":{"phone":"5516991966257","message":"Teste coordenadas percentuais OK"}}'

