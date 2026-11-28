# Agentes de Elevatec (versión local)

Equipo de agentes de marketing que funciona en este PC mientras el panel se pasa a Vercel. Cuando el panel esté listo, el motor se lleva tal cual y solo cambia el almacén (`src/store.ts`: SQLite aquí, Supabase allí).

| Agente | Qué hace | Datos que usa |
|---|---|---|
| **Atlas** | Mano derecha: recibe el encargo, lo reparte y te responde | Los informes del resto |
| **Lince** | Analiza perfiles de Instagram y el top de un hashtag | API oficial de Meta (cuentas business/creator; 30 hashtags cada 7 días) y búsqueda web para encontrar candidatas |
| **Musa** | Ideas de reels, carruseles y posts | Kit de marca, biblioteca y análisis de Lince |
| **Pluma** | Captions, LinkedIn y newsletters | Kit de marca y biblioteca |
| **Radar** | Noticias de IA, tecnología y marketing, y webs de la competencia | RSS de `config/radar-fuentes.json` y búsqueda web de DeepSeek |
| **Brújula** | Auditoría SEO/GEO de páginas y si los motores de IA citan a la marca | La web, búsqueda web de DeepSeek, biblioteca y DeepSeek (ChatGPT, opcional) |
| **Cifra** | Evolución de la cuenta de Instagram de la marca y gasto de IA | API de Meta y la base local |

El modelo es DeepSeek (`deepseek-flash`). La búsqueda web y la lectura de páginas que no se pueden leer directamente usan las API de Search y Fetch de DeepSeek, con la misma clave: 0,75 $ por cada 1.000 peticiones. DeepSeek procesa los datos en China: no se le pasan datos personales de clientes, leads ni menores.

## Requisitos

Node 24 o superior (ya instalado). No hace falta `npm install` para usarlo; solo para `npm run check`.

## Claves

Se guardan como variables de usuario de Windows, nunca en ficheros. En una terminal:

```bash
setx DEEPSEEK_API_KEY "tu-clave"
setx META_IG_ACCESS_TOKEN "tu-token"
setx META_IG_USER_ID "id-de-la-cuenta-de-instagram"
```

La web y la línea de comandos las leen de las variables de usuario de Windows, aunque la terminal se abriera antes de guardarlas.

| Variable | Para qué | Obligatoria |
|---|---|---|
| `DEEPSEEK_API_KEY` | Que respondan los agentes | Sí |
| `META_IG_ACCESS_TOKEN`, `META_IG_USER_ID` | Lince y Cifra (Instagram) | Para Instagram |
| `META_GRAPH_VERSION` | Versión de la Graph API (por defecto `v26.0`) | No |
| `BRUJULA_OPENAI=1` | Que Brújula también pregunte a ChatGPT (gasta de la cuenta de OpenAI) | No |
| `PORT` | Puerto de la web (por defecto 4321) | No |

El token de Meta sale de una app de Meta con Facebook Login, vinculada a la cuenta profesional de Instagram de Elevatec y a su página de Facebook, con los permisos `instagram_basic`, `instagram_manage_insights` y `pages_read_engagement`. Para los hashtags hace falta además la función "Instagram Public Content Access". Lo más cómodo es un token de usuario del sistema de Business Manager, que no caduca.

## Conseguir el token de Meta (Lince y Cifra)

Meta va cambiando los nombres de los menús; si alguno no coincide, busca el más parecido.

**Antes de empezar.** La cuenta de Instagram de la marca tiene que ser profesional (empresa o creador) y estar vinculada a una página de Facebook en la que tengas control total. Se comprueba en Instagram, en Configuración → Tipo de cuenta y herramientas, y en la página de Facebook, en Configuración → Cuentas vinculadas.

**1. Crear la app** (solo la primera vez):
- Entra en [developers.facebook.com/apps](https://developers.facebook.com/apps) con tu Facebook y pulsa **Crear app**.
- Si te pide un caso de uso, elige **Otro** y el tipo **Empresa** (Business).
- Dentro de la app, añade el producto **Instagram** con la opción de configurar la API **con inicio de sesión de Facebook**.
- No hace falta revisión de Meta: la app solo lee vuestra propia cuenta.

**2. Sacar un token** en el [Explorador de la Graph API](https://developers.facebook.com/tools/explorer):
- En "Meta App", elige tu app. En "Usuario o página", elige **Obtener token de acceso de usuario**.
- Marca los permisos `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` y `pages_show_list`.
- Pulsa **Generate Access Token** y, en la ventana de Facebook, elige la página y la cuenta de Instagram de la marca.

**3. Alargarlo a 60 días:**
- Copia el token en el [Depurador de tokens](https://developers.facebook.com/tools/debug/accesstoken), pulsa **Depurar** y abajo **Ampliar token de acceso** (Extend Access Token).
- El token nuevo dura unos 60 días. Cuando caduque, los agentes dirán "El token de Meta ha caducado" y se repiten los pasos 2 y 3.

**4. El id de la cuenta de Instagram.** En el explorador, con el token puesto, haz la consulta `me/accounts?fields=name,instagram_business_account` y pulsa Enviar. El número que aparece en `instagram_business_account → id`, junto a la página de la marca, es el `META_IG_USER_ID`.

**5. Guardarlos** en una terminal:

```bash
setx META_IG_ACCESS_TOKEN "el-token-de-60-dias"
setx META_IG_USER_ID "el-id-del-paso-4"
```

**Sin caducidad (opcional).** Si la página y la cuenta de Instagram están en el portfolio de empresa de Meta, se puede crear un usuario del sistema y generar un token que no caduca:
- Configuración del negocio → Usuarios del sistema → Añadir.
- Asígnale la app, la página y la cuenta de Instagram.
- Genera el token con los mismos cuatro permisos y sin caducidad.

Meta recomienda renovarlo igualmente cada 60 días.

## Uso

```bash
npm start
```

Abre http://localhost:4321. La web solo es accesible desde este PC. Detrás del chat hay un sistema solar en 3D dibujado en tiempo real: Atlas es el sol y los agentes, con sus caras, son los planetas que orbitan por delante y por detrás, con estelas, cinturón de asteroides, viento solar que recorre el panel y estrellas; se ve a pleno en la bienvenida y muy tenue durante una conversación. Al pasar el ratón por un planeta, el tiempo se ralentiza, el planeta crece y se ilumina su órbita; al hacer clic estalla en partículas y deja escrito el encargo para ese agente. Las sugerencias de la bienvenida llevan cada una su agente. En la oficina, al pasar el ratón por un muñeco crece, saluda y enseña su ficha (qué hace, qué está haciendo y su actividad de 30 días); al hacer clic lleva al chat con su encargo empezado. La tipografía es Fredoka (títulos y botones) y Nunito (texto), con detalles animados: los títulos caen letra a letra, las pestañas hacen una ola al pasar el ratón, las tarjetas se inclinan con un reflejo de luz y, en el lateral, cada conversación y cada muñeco del equipo enseñan un bocadillo de cómic al pasar por encima. La flecha junto al título (y el «atrás» del navegador) vuelve a la vista, conversación o pieza anterior; cada una tiene su dirección (`#chat/<id>`, `#pieces`, `#pieza/<marca>/<id>`…), así que también se pueden guardar o abrir directamente. Tiene cinco pestañas: el chat con Atlas, los perfiles de Instagram analizados, el equipo (con lo aprendido y la biblioteca), las piezas creadas y el seguimiento de encargos.

Para hacer un encargo desde la terminal:

```bash
npm run cli -- --informes "Novedades de IA de esta semana y 3 ideas de reels"
```

Las conversaciones y los datos de Instagram se guardan en `datos/agentes.db`, que no se sube a git. Los perfiles marcados como "Seguir cada semana" se actualizan solos mientras la web está abierta, cuando sus datos tienen más de 7 días.

### Arranque automático con Windows

Para que la web (y las tareas automáticas) esté siempre en marcha sin abrir una terminal:

```powershell
powershell -ExecutionPolicy Bypass -File scriptsrranque-windows.ps1
```

Crea la tarea programada «Agentes Elevatec» (no necesita permisos de administrador): al iniciar sesión arranca el servidor sin ventana (`scripts/arranque-windows.vbs`) y su salida va a `datos/servidor.log`. Se usa una tarea programada y no la carpeta Inicio porque Windows retrasa los programas de esa carpeta uno o dos minutos tras entrar. Para quitarla, el mismo comando con `-Quitar`. Con el arranque automático puesto no hace falta `npm start`; si lo lanzas igualmente, el segundo se cierra porque el puerto ya está ocupado. Tras actualizar el código, cierra el proceso `node.exe` del servidor y lanza la tarea (`Start-ScheduledTask 'Agentes Elevatec'`) o reinicia la sesión para que cargue la versión nueva.

### Mientras trabajan y al terminar

- Mientras el equipo trabaja, el chat enseña quién está trabajando (y se ilumina en la barra lateral) y un desglose de sus 3 últimos pasos: qué busca, qué lee, a quién encarga. Solo se actualiza lo que cambia, sin redibujar la conversación.
- Al terminar, DeepSeek Flash propone 2-3 respuestas para seguir («Sí, pide a Pluma la versión de LinkedIn»; `src/suggest.ts`, unos céntimos de céntimo). La primera aparece en la caja de escritura: Tab la rellena y otro Tab pasa a la siguiente. También salen como botones encima de la caja.

## Aprendizaje y control de calidad

- Cada respuesta e informe tiene 👍 y 👎. 👍 la guarda como ejemplo: el agente ve hasta 2 ejemplos parecidos al encargo y los imita. 👎 con una nota la convierte en regla fija del agente.
- En la pestaña Equipo se ven, añaden y borran las reglas (por agente o para todos) y los ejemplos.
- Lupa revisa la respuesta final de Atlas antes de entregarla: datos que salgan de los informes o de la ficha de la marca, reglas, nada cortado y nada de "he publicado". Si falla, Atlas la corrige una vez.

## Biblioteca de conocimiento

Cada marca tiene una biblioteca en `conocimiento/<marca>/`: documentos Markdown que Atlas, Musa, Pluma y Brújula consultan (herramienta `consultar_biblioteca`) antes de dar datos de servicios, precios, proyectos o casos.

- Los `web-*.md` se importan tal cual de la web de la marca, con su enlace como fuente, y se sustituyen al reimportar. Para cambiarlos, cambia la web y reimporta.
- El resto los escribe el equipo: casos con cifras, preguntas frecuentes, posts que funcionaron, respuestas del CEO… Formato: `# Título`, una línea opcional `Fuente: <url>` y el texto.
- Se gestionan en la pestaña Equipo (añadir, editar, borrar, «Reimportar la web») o desde la terminal:

```bash
npm run biblioteca -- importar
npm run biblioteca -- listar
npm run biblioteca -- buscar "precio auditoría GEO"
```

## Piezas: carruseles y reels listos para publicar

Pide a Atlas «hazme un carrusel listo para publicar sobre…» y Musa lo diseña: describe cada slide (portada, dato, lista, pasos, frase o llamada a la acción) y `src/pieces.ts` lo pinta con la plantilla de la marca (`assets/carrusel.css`, la de los carruseles de Elevatec) y lo pasa a PNG 1080×1350 con Chrome o Edge sin ventana. El modelo no escribe HTML: todo el texto se escapa, y si algo no cabe la plantilla reduce la letra.

- Cada pieza queda en `piezas/<marca>/<fecha>-<título>/`: un PNG y un HTML por slide, `CAPTION.txt` y `pieza.json`. No se sube a git.
- La pestaña Piezas las separa en dos apartados, Carruseles y Reels, agrupadas por día de creación (más recientes o más antiguas primero), con la fecha y hora de cada una, y enseña cada pieza como una publicación de Instagram con su caption debajo (hashtags y menciones resaltados, «ver más» y «Copiar caption»). Al abrir una pieza, el visor de slides (con flechas y puntos) o el vídeo queda al lado de su caption completo; desde ahí se descarga cada slide o el vídeo. «Descargar carrusel y caption» (y «Descargar» en la tarjeta) baja un ZIP con todas las slides en orden y `CAPTION.txt`. Los enlaces que da Musa (`http://localhost:4321/#pieza/...`) abren la pieza en su apartado.
- Reels: pide «hazme un reel sobre…» y Musa lo produce con `crear_reel`. Elige entre 12 escenas animadas (gancho, chat, dato, barras, tarjetas, pasos, comparación, web, móvil, frase, cronología y cierre), sus textos y sus assets. El modelo no escribe animaciones ni código: todo el texto se escapa.
  - **Sincronización** (`src/words.ts`): la voz cedar de OpenAI dice cada frase y `whisper-1` mide cuándo suena cada palabra. Cada elemento aparece al nombrarlo y los subtítulos van palabra por palabra, con los números en cifras. Si la voz no dice el guion (se reconoce menos del 60 %), se repite una vez; si sigue mal, la pieza lleva un aviso.
  - **Montaje** (`src/motion.ts` y `assets/reel/`): elige temas, clips, transiciones (iris, barrido, zoom, cortina y empuje) y efectos, y HyperFrames 0.9.82 renderiza en local con tu Chrome. Se ejecuta sin claves de API en su entorno y con la telemetría, las actualizaciones y las instalaciones automáticas desactivadas.
  - **Biblioteca** (`assets/reel/assets.json`): objetos 3D y clips en los azules de la marca, capturas reales de la web e iconos. Para añadir un asset, copia el archivo en su carpeta (`objetos` en PNG con fondo transparente, `clips` en MP4 vertical de unos 15 s, `capturas` en JPG) y descríbelo en `assets.json`; Musa lo verá tras reiniciar el servidor. Los efectos de sonido son de Pixabay (`assets/reel/sfx/CREDITS.md`).
  - **Revisión**: antes de renderizar se buscan errores de la página y fallos graves de diseño; después se comprueban el tamaño, la duración, el audio y que no haya tramos en negro. Si algo falla, Musa recibe el motivo y no se entrega el vídeo.
  - Duración ≈ caracteres de locución / 15 + 0,5 s por escena; más de 60 s se rechaza antes de generar. Tarda entre uno y tres minutos, de uno en uno, y la voz cuesta en torno a un céntimo. Sin `OPENAI_API_KEY` sale con música y efectos, sin voz ni subtítulos. Necesita ffmpeg, Chrome y `npm install --ignore-scripts`.
  - Tras tocar `assets/reel`, `node scripts/muestra-escenas.ts <carpeta>` monta cuatro vídeos de muestra (las 12 escenas y textos al límite) y `node scripts/prueba-escenas.ts <carpeta> 12` pasa por la revisión 12 composiciones con textos de distinta longitud; ninguno genera voz ni tiene coste. Mira también los vídeos: la revisión encuentra textos montados, cortados y errores de código, pero no siempre un elemento que tapa parte de un texto.
- Si Chrome no está en su ruta habitual, define `CHROME` con la ruta del ejecutable.

## La oficina

Arriba de la pestaña Equipo hay un panel tipo estación espacial (estrellas que titilan con alguna fugaz, radar y órbitas con satélites alrededor de Atlas, corriente continua por todas las líneas y una ligera inclinación 3D al mover el ratón) con todo el equipo: tú arriba, Atlas en el centro como jefe, Lupa en la salida hacia ti, los especialistas alrededor y los recursos que consultan en el borde (Web, Instagram, Biblioteca, Motores IA y Piezas). Cada agente tiene su muñeco estilo Mii, dibujado en SVG en la propia página: en la oficina, de cuerpo entero sobre una plataforma luminosa, respira, parpadea y mueve los brazos; cuando trabaja saca un portátil y teclea; Atlas señala al dar una orden, quien la recibe salta y quien entrega su informe levanta la mano. En la barra lateral, el chat y las fichas sale su cara, que también parpadea. Cuando hay un encargo en marcha, sea del chat o de una tarea automática, la energía fluye sin parar por la línea de lo que se está haciendo en ese momento (aunque el paso aún no haya terminado) y además reproduce sus eventos reales con partículas por las líneas: órdenes en azul, consultas en turquesa, informes en el color del agente y la respuesta y las piezas en ámbar; el agente que trabaja gira con un anillo y dice qué hace. En reposo hay un flujo suave de ambiente, y «Reproducir el último encargo» lo repite como animación.

## Tareas automáticas

Encargos que Atlas hace solo, cada día, cada semana o cada mes a una hora de Madrid. Cada ejecución crea una conversación «⏱ nombre · fecha» con el resultado. Vienen dos de ejemplo:

- Resumen semanal de novedades: cada lunes a las 08:00, Radar trae las 5 novedades de la semana y Musa propone 3 ideas.
- Informe mensual de la cuenta: el día 1 a las 09:00, Cifra compara el mes con el anterior y con los referentes, y el gasto de IA.

Se crean, editan, pausan, lanzan al momento y borran en la pestaña Equipo. Solo se ejecutan con el servidor en marcha (`npm start`): comprueba cada minuto si toca alguna, y si el PC estaba apagado a la hora prevista la hace una vez al arrancar. Se guardan en la tabla `agent_tasks` (`src/schedule.ts` calcula los horarios).

## Seguimiento

La pestaña Seguimiento muestra cada encargo paso a paso: qué agente pensó, a quién encargó qué, cada herramienta con sus argumentos, su tiempo, su coste y si falló, los informes, la revisión de Lupa y la respuesta. Arriba, el resumen del periodo: encargos, fallidos, coste, valoraciones 👍/👎, respuestas corregidas por Lupa, coste por agente y fallos por herramienta. Se guarda en la tabla `agent_run_events`; los encargos anteriores a esta versión solo tienen totales.

## Banco de pruebas

```bash
npm run banco
```

Pasa los 11 encargos de `evals/casos.json` al equipo y pone nota a cada respuesta con comprobaciones fijas (agentes usados, textos obligatorios o prohibidos) y un juez IA (GPT-5.5 si hay clave de OpenAI; si no, DeepSeek V4 Pro). Un caso aprueba con nota 4 o más y sin fallos fijos. Cuesta unos 0,13 $ y tarda unos 3 minutos. El juez ve también los fragmentos de la biblioteca que consultaron los agentes.

- Usa una base aparte (`datos/evals.db`) con una copia de las reglas y ejemplos, así que no ensucia las conversaciones.
- Guarda el resultado en `evals/resultados/` y lo compara con la última pasada de la misma configuración.
- Opciones: `--modelo gpt-5.4-mini`, `--casos caption,noticias`, `--sin-lupa`, `--sin-aprendizaje`, `--juez deepseek-v4-pro`.

Pásalo antes y después de cambiar un prompt, un modelo o muchas reglas, para ver si mejora o empeora.

## Configuración

- `config/marcas.json`: marcas con su kit (tono, idioma, hashtags, reglas, web, Instagram y cómo puede aparecer su nombre en una respuesta de IA).
- `config/radar-fuentes.json`: medios que lee Radar. Solo RSS de los propios medios: el de Google News no permite uso comercial.

## Comprobar

```bash
npm test
```

Los tests usan el runner de Node y no necesitan claves.

```bash
npm run check
```

Revisa los tipos con TypeScript; necesita haber hecho `npm install` antes.

## Estructura

- `src/engine.ts`: prompts, herramientas y el motor por pasos (Atlas delega con `pedir_a_agente`).
- `src/runner.ts`: guardar el encargo y avanzar la ejecución.
- `src/server.ts`: la web local.
- `src/cli.ts`: la línea de comandos.
- `src/store.ts`: el almacén (SQLite).
- `src/deepseek.ts`, `src/instagram-*.ts`, `src/radar.ts`, `src/web.ts` y `src/geo.ts`: los conectores.
- `public/index.html`: la página.

La misma lógica está en el panel actual, en la rama `agentes-marketing` de `schema-harmony-hub`. Al pasar a Vercel conviene partir de esta versión, que ya trae a Radar, Brújula y Cifra.
