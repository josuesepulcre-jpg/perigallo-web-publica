# Actualizar la carta de vinos

La dirección impresa en el QR es <https://perigallo.com/carta-vinos/>. Conserva esa ruta y el nombre del PDF.

1. Edita el nombre, precio o descripción en su bloque `<article class="wine">` dentro de `carta-vinos/index.html`. Cada categoría agrupa sus referencias. La página es la fuente del PDF.
2. En la raíz del proyecto, arranca la vista previa con `node scripts/preview-perigalla.mjs` y abre <http://127.0.0.1:4173/carta-vinos/>.
3. Instala Playwright en un entorno virtual con `python -m pip install playwright`. Si tienes Google Chrome, ejecuta `python scripts/render-carta-vinos.py --browser chrome`. Si usas Chromium de Playwright, ejecuta `python -m playwright install chromium` una vez y luego `python scripts/render-carta-vinos.py`.
4. Comprueba en la vista previa los precios, la navegación y la descarga. Guarda en el mismo commit el HTML y el PDF regenerado. Si amplías la carta, revisa visualmente los saltos de página del PDF.
5. Con el acceso de despliegue existente de Plesk, comprueba el destino activo de `/var/www/vhosts/perigallo.com/perigallo.com`. Guarda una copia privada de la carpeta publicada y actualiza únicamente `carta-vinos/` con la versión validada, incluido su `.htaccess`. Verifica por HTTPS la página y el PDF desde una sesión pública.

La carta se publica directamente en el document root de Plesk. El publicador automático de OVH tiene una lista de rutas gestionada por el administrador. Para incorporar esta carpeta a ese flujo, el administrador debe habilitar su ámbito y revisar su configuración antes de activarlo. El HTML y el PDF publicados se conservan en GitHub.
