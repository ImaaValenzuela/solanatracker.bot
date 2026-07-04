#!/bin/bash

# Colores para la salida
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # Sin color

echo -e "${BLUE}=== Ejecutando validación de código ===${NC}"

# Función para ejecutar el linter
run_lint() {
  npm run lint
}

# Ejecutar el primer chequeo
echo -e "\n🔍 Corriendo ESLint..."
run_lint
LINT_EXIT=$?

if [ $LINT_EXIT -eq 0 ]; then
  echo -e "\n${GREEN}✅ ¡Todos los checks han pasado con éxito!${NC}"
  exit 0
else
  echo -e "\n${YELLOW}⚠️ Se encontraron problemas. Intentando corregirlos automáticamente...${NC}"
  
  # Ejecutar la corrección automática
  npm run lint:fix
  FIX_EXIT=$?
  
  # Volver a verificar después de corregir
  echo -e "\n🔍 Validando de nuevo tras la corrección..."
  run_lint
  RECHECK_EXIT=$?
  
  if [ $RECHECK_EXIT -eq 0 ]; then
    echo -e "\n${GREEN}✅ ¡Todos los checks han pasado con éxito tras corregir los errores automáticamente!${NC}"
    exit 0
  else
    echo -e "\n${RED}❌ Aún quedan problemas que no se pudieron corregir de forma automática.${NC}"
    exit 1
  fi
fi
