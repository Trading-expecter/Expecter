# EXPECTER XAUUSD 4.0.1

Proyecto estático e independiente para GitHub Pages. Utiliza **BiQuote.io** como fuente de cotizaciones e historial, dibuja velas y estructuras técnicas y permite pedir una lectura explicativa a OpenRouter.

## Qué incluye

- Cotización `XAUUSD` con Bid, Ask, Mid, spread, hora, edad y estado de mercado.
- SignalR de BiQuote para ticks y velas cerradas; suscripción con `['XAUUSD']` y reconexión automática.
- REST estricto como respaldo cada 5 segundos (`allowStale=false`).
- Rechazo de ticks de otros símbolos, precios inválidos, timestamps desconocidos y cotizaciones de más de 180 segundos.
- Historial H1, M30, M15 y M5. La vela `isOpen: true` se muestra, pero no se usa en el análisis.
- Gráfico Canvas con FVG, BOS, sweeps, order blocks y niveles de liquidez cuando se detectan en las velas recibidas.
- Motor de confluencia determinista; por defecto no opera y presenta `NO TRADE` si falta cualquier condición o RR estructural 2:1.
- Análisis explicativo opcional con OpenRouter. La IA no puede inventar precios ni modificar el bloqueo del motor.
- Registro local de resultados demo y win rate con `localStorage`. Incluye los dos resultados previos ya registrados en la prueba (1 ganada y 1 perdida), para iniciar el seguimiento en 50%.
- Diseño adaptable a teléfonos y PC.

## Fuente de mercado y credenciales

**BiQuote.io no requiere API key** para cotizaciones, velas ni SignalR.

La clave de OpenRouter es opcional y se introduce desde `Configuración` dentro de la app. Se guarda en el almacenamiento local de ese navegador; no está escrita en los archivos ni se sube al repositorio por el código. Aun así, en una web estática una clave en el navegador no es un secreto de servidor. Para protección real se necesita un backend/proxy privado. No uses claves que ya hayas compartido en conversaciones o repositorios.

## Instalación en GitHub Pages

1. Descomprime el ZIP.
2. Sube **todo el contenido de la carpeta** `expecter-xauusd` a la raíz de la rama `main` del repositorio que publica GitHub Pages. Conserva los nombres y carpetas.
3. En GitHub, abre **Settings → Pages** y confirma que la publicación utiliza `main` y `/ (root)`.
4. Espera a que termine el despliegue de Pages y abre la URL publicada.
5. La app puede consultar BiQuote sin una clave. Para el análisis IA, abre `Configuración`, pega una clave nueva de OpenRouter y guarda.

No mezcles estos archivos con el parche parcial anterior: este ZIP es el proyecto independiente completo.

## Pruebas locales

Requiere Node.js 20 o posterior para ejecutar los tests. No necesita dependencias npm.

```bash
npm test
npm run check
```

Para abrir la app localmente, desde esta carpeta:

```bash
python -m http.server 8000
```

Luego abre `http://localhost:8000`.

## Comportamiento de seguridad y límites

- Si BiQuote devuelve 404, no hay precio actualizado en su ventana estricta: la app muestra `SIN DATOS EN VIVO` y bloquea IA/señales.
- Si SignalR no conecta, el proyecto usa REST cada 5 segundos; no afirma que sea un flujo de ticks.
- La app no crea órdenes, no conecta una cuenta de broker y no ejecuta operaciones.
- Los precios BiQuote son indicativos del feed de su proveedor, no precios oficiales de un mercado central. Comprueba siempre diferencias de spread/precio frente a tu broker.
- El motor técnico es una herramienta experimental. Sus marcas pueden variar según la calidad y disponibilidad de las velas históricas. No garantiza resultados.
- El registro de operaciones se guarda solo en el navegador donde se usa; no sincroniza entre dispositivos.

## Archivos

- `index.html`: interfaz.
- `styles.css`: diseño adaptable.
- `config.js`: símbolo, proveedor, intervalos y límites de frescura.
- `biquote.js`: REST, SignalR y validación estricta de mercado.
- `indicators.js`: EMA, ATR, pivotes, FVG, sweeps, OB y confluencia multi-temporal.
- `chart.js`: gráfico de velas y anotaciones.
- `ai.js`: cliente opcional de OpenRouter con validación de IDs de anotaciones.
- `app.js`: interfaz, sincronización y registro demo.
- `tests/core.test.js`: pruebas automatizadas de parsing, frescura, símbolo, velas y suscripción.
