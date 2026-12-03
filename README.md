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

Abre http://localhost:4321. La web solo es accesible desde este PC (para el móvil, mira «Probarla en el móvil»). Detrás del chat hay un sistema solar en 3D dibujado en tiempo real: Atlas es el sol y los agentes, con sus caras, son los planetas que orbitan por delante y por detrás, con estelas, cinturón de asteroides, viento solar que recorre el panel y estrellas; se ve a pleno en la bienvenida y muy tenue durante una conversación. Al pasar el ratón por un planeta, el tiempo se ralentiza, el planeta crece y se ilumina su órbita; al hacer clic estalla en partículas y deja escrito el encargo para ese agente. Las sugerencias de la bienvenida llevan cada una su agente. En la oficina, al pasar el ratón por un muñeco crece, saluda y enseña su ficha (qué hace, qué está haciendo y su actividad de 30 días); al hacer clic lleva al chat con su encargo empezado. La tipografía es Fredoka (títulos y botones) y Nunito (texto), con detalles animados: los títulos caen letra a letra, las pestañas hacen una ola al pasar el ratón, las tarjetas se inclinan con un reflejo de luz y, en el lateral, cada conversación y cada muñeco del equipo enseñan un bocadillo de cómic al pasar por encima. La flecha junto al título (y el «atrás» del navegador) vuelve a la vista, conversación o pieza anterior; cada una tiene su dirección (`#chat/<id>`, `#pieces`, `#pieza/<marca>/<id>`…), así que también se pueden guardar o abrir directamente. Tiene cinco pestañas: el chat con Atlas, los perfiles de Instagram analizados, el equipo (con lo aprendido y la biblioteca), las piezas creadas y el seguimiento de encargos.

Para hacer un encargo desde la terminal:

```bash
npm run cli -- --informes "Novedades de IA de esta semana y 3 ideas de reels"
```

Las conversaciones y los datos de Instagram se guardan en `datos/agentes.db`, que no se sube a git. Los perfiles marcados como "Seguir cada semana" se actualizan solos mientras la web está abierta, cuando sus datos tienen más de 7 días.

### Probarla en el móvil (misma red)

Para abrirla en el móvil o en otro aparato de la misma wifi (o de Tailscale), arranca el servidor con un código de acceso de al menos 6 caracteres:

```powershell
$env:AGENTES_CODIGO = "TU-CODIGO"; npm start
```

- Al arrancar, el servidor dice sus direcciones (por ejemplo `http://192.168.1.40:4321`). Ábrela en el móvil y escribe el código: se recuerda 12 horas.
- Desde fuera del PC no se ve nada sin el código, ni la página ni la API. Tras 8 intentos fallidos, ese aparato espera 10 minutos.
- Desde el propio PC no se pide el código.
- Es http sin cifrar: úsalo solo en redes de confianza, no en una wifi pública.
- No pongas el código en ningún archivo del proyecto. Sin `AGENTES_CODIGO`, el servidor solo responde dentro de este PC, como siempre. El arranque automático no lo usa.
- Si no carga, mira que Windows deje pasar a Node en esa red (Cortafuegos de Windows) y que el router no aísle los aparatos entre sí, como pasa en algunas redes de invitados.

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

Pide a Atlas «hazme un carrusel sobre…» o «hazme un reel sobre…». **Nada se monta sin tu aprobación**: primero se prepara un guion, se comprueban sus datos y lo revisas en la web.

### Guion → comprobación → aprobación → montaje

1. **Guion** (`src/drafts.ts`): Musa lo guarda con `crear_carrusel` o `crear_reel`. En «datos» pone cada cifra, fecha, norma o afirmación comprobable con el id de su fuente (F1, F2…) y la cita exacta. Las últimas vueltas de Musa solo sirven para guardar, así que no puede gastarlas todas investigando.
2. **Registro de fuentes** (`src/evidence.ts`): todo lo que leen los agentes en el encargo (páginas, noticias, biblioteca, datos…) y lo que escribe la persona. Musa copia de ahí las citas con `ver_fuentes`, no de los resúmenes de otros agentes. Lo que responde un motor de IA no vale como fuente.
3. **Comprobación** (`src/factcheck.ts`):
   - El código, siempre igual: no hay huecos como «[PENDIENTE]», cada cifra tiene una fuente, cada cita aparece tal cual en lo consultado (en una tabla basta con que la cifra y sus palabras estén en la misma fila), las normas se apoyan en una fuente oficial (UE, BOE, AEPD…) y no se usan datos de las cuentas de ejemplo. Las fechas y números del campo «fuente» no se comprueban: dicen de dónde sale el dato.
   - Lupa (IA): si la fuente dice de verdad lo mismo, sin generalizar ni dejarse excepciones, y si la portada, el inicio del caption y el cierre son ciertos leídos solos.
   - Si se pide una duración, se comprueba al guardar: lejos de lo pedido se rechaza; cerca, se guarda con un aviso. Si el texto de Musa pone algo en un campo que esa slide o escena no tiene, se rechaza con la lista de campos, y guardar lo mismo no crea otra versión.
   - Musa corrige los fallos una vez y Atlas puede pedirle alguna corrección más, con un límite para que no se alargue. Los avisos que queden se te enseñan. **Reduce errores, pero no los evita todos: lee la pieza antes de aprobarla.**
4. **Aprobación**: en el Estudio (ver abajo). Al guardar se vuelve a comprobar. Si quedan avisos, aprobar pide una confirmación.
5. **Montaje**: cada cambio sube la versión y solo se monta la que has aprobado, una vez. Si falla o se cierra el programa, el guion queda en «No se pudo montar» y se puede corregir o volver a aprobar. Su coste se suma al encargo y sale en Seguimiento.

Si la persona pide un número exacto de slides o escenas, no se guarda un guion con otro número. El modelo no escribe HTML ni animaciones: el código limpia los campos, escapa los textos y aplica la plantilla de la marca (`assets/carrusel.css` y `assets/reel/`). Si un guion tiene fallos de formato, la herramienta le dice a Musa cuáles y le enseña un ejemplo. Los errores pequeños de JSON (comas finales, saltos de línea…) se arreglan solos, pero una llamada cortada nunca se completa (`src/toolargs.ts`).

El modo estricto de DeepSeek (beta) está probado, pero no activado: con la herramienta real, el 29/11/2026, salieron sin fallos 22 de 24 guiones frente a 18 de 24. Los fallos de formato bajaron de 2 a 0, pero son pocas pruebas, no controla la longitud y todas las llamadas de Musa dependerían de un servicio en beta.

- Cada pieza queda en `piezas/<marca>/<fecha>-<título>/`: un PNG y un HTML por slide, `CAPTION.txt` y `pieza.json`. No se sube a git.
- En las listas se ven miniaturas JPG de 400 px (`GET /piezas/<marca>/<id>/mini/<imagen>.png`): ffmpeg las hace la primera vez y las guarda en la carpeta `_mini` de cada pieza; la imagen grande solo se carga al abrir la pieza.
- La pestaña Piezas tiene cuatro apartados: Por aprobar, Listas, Publicadas y Archivo (que también guarda los guiones descartados, para recuperarlos), con buscador, filtro por tipo y orden. Las versiones de una misma pieza van juntas en una tarjeta (las que salen de otra con «Hacer otra versión» y las que tienen el mismo título salvo el número de versión). Al abrir una pieza se puede apuntar como publicada (fecha y enlace; no publica nada), archivar o hacer otra versión. Archivar no borra nada y se puede deshacer. «Descargar carrusel y caption» baja un ZIP con las slides en orden y `CAPTION.txt`. Los enlaces `#pieza/...` abren la pieza.
- Reels: Musa elige entre 12 escenas animadas (gancho, chat, dato, barras, tarjetas, pasos, comparación, web, móvil, frase, cronología y cierre), sus textos y sus assets. El modelo no escribe animaciones ni código: todo el texto se escapa.
  - **Sincronización** (`src/words.ts`): la voz cedar de OpenAI dice cada frase y `whisper-1` mide cuándo suena cada palabra. Cada elemento aparece al nombrarlo y los subtítulos van palabra por palabra, con los números en cifras. Si la voz no dice el guion (se reconoce menos del 60 %), se repite una vez; si sigue mal, la pieza lleva un aviso.
  - **Montaje** (`src/motion.ts` y `assets/reel/`): elige temas, clips, transiciones (iris, barrido, zoom, cortina y empuje) y efectos, y HyperFrames 0.9.82 renderiza en local con tu Chrome. Se ejecuta sin claves de API en su entorno y con la telemetría, las actualizaciones y las instalaciones automáticas desactivadas.
  - **Biblioteca** (`assets/reel/assets.json`): objetos 3D y clips en los azules de la marca, capturas reales de la web e iconos. Para añadir un asset, copia el archivo en su carpeta (`objetos` en PNG con fondo transparente, `clips` en MP4 vertical de unos 15 s, `capturas` en JPG) y descríbelo en `assets.json`; Musa lo verá tras reiniciar el servidor. Los efectos de sonido son de Pixabay (`assets/reel/sfx/CREDITS.md`).
  - **Revisión**: antes de renderizar se buscan errores de la página y fallos graves de diseño; después se comprueban el tamaño, la duración, el audio y que no haya tramos en negro. Si algo falla, no se entrega el vídeo y el motivo aparece en el guion para corregirlo.
  - Duración ≈ caracteres de locución / 15 + 0,5 s por escena; más de 60 s se rechaza antes de generar. Tarda entre uno y tres minutos, de uno en uno, y la voz cuesta en torno a un céntimo. Sin `OPENAI_API_KEY` sale con música y efectos, sin voz ni subtítulos. Necesita ffmpeg, Chrome y `npm install --ignore-scripts`.
  - Tras tocar `assets/reel`, `node scripts/muestra-escenas.ts <carpeta>` monta cuatro vídeos de muestra (las 12 escenas y textos al límite) y `node scripts/prueba-escenas.ts <carpeta> 12` pasa por la revisión 12 composiciones con textos de distinta longitud; ninguno genera voz ni tiene coste. Mira también los vídeos: la revisión encuentra textos montados, cortados y errores de código, pero no siempre un elemento que tapa parte de un texto.
- Si Chrome no está en su ruta habitual, define `CHROME` con la ruta del ejecutable.

### El Estudio

Al abrir un guion, el chat queda a un lado y el guion al otro (en el móvil se cambia con un botón). Lo que hace está en `src/studio.ts` y `public/js/estudio.js`:
- **Vista previa en vivo**: se actualiza al escribir, sin guardar. Los reels se reproducen animados antes de montar el vídeo, sin voz y sin coste; los tiempos se calculan por la longitud de cada frase, así que son aproximados. La vista previa va en un marco aislado que no puede cargar nada: lleva dentro el código, las fuentes y las imágenes, y la página le pasa los clips.
- **Rehacer una parte**: Musa propone otra versión de una sola slide o escena. No puede añadir cifras que no estén en la pieza, en sus datos o en lo que se le pide, y no se guarda nada hasta que la persona la usa y guarda. El vídeo o las slides se montan enteros al aprobar.
- **Versiones**: se guarda cada versión con su última comprobación y sus fuentes, así que al recuperarla vuelven también sus fuentes. Se pueden ver, comparar y recuperar (como una versión nueva). De los guiones anteriores a esta función solo está la versión que había entonces.
- **Chat**: con «Sobre el guion abierto» marcado, el mensaje lleva el enlace del guion. Si Musa lo cambia, se actualiza solo. Si hay cambios sin guardar, no se envía, para no pisarlos.
- **Descartar**: si se dice el motivo, el equipo propone una regla. Solo se guarda si la persona la acepta, y antes puede cambiarla.

## Hoy, buscador y accesibilidad

- **Hoy** es el inicio: guiones por aprobar, trabajos en marcha, piezas listas, próximas tareas, avisos y resumen de los últimos 7 días. Se actualiza cada 15 segundos.
- **Ctrl+K** busca conversaciones, guiones, piezas y acciones. Los títulos largos de las conversaciones se acortan solo al mostrarlos.
- Los lectores de pantalla reciben quién está trabajando y cuándo ha terminado, no cada paso. Con «reducir movimiento» activado en el sistema, la página no usa animaciones ni transiciones (la vista previa de un reel solo se mueve si se pulsa reproducir).

## La oficina

Arriba de la pestaña Equipo hay un panel tipo estación espacial (estrellas que titilan con alguna fugaz, radar y órbitas con satélites alrededor de Atlas, corriente continua por todas las líneas y una ligera inclinación 3D al mover el ratón) con todo el equipo: tú arriba, Atlas en el centro como jefe, Lupa en la salida hacia ti, los especialistas alrededor y los recursos que consultan en el borde (Web, Instagram, Biblioteca, Motores IA y Piezas). Cada agente tiene su muñeco estilo Mii, dibujado en SVG en la propia página: en la oficina, de cuerpo entero sobre una plataforma luminosa, respira, parpadea y mueve los brazos; cuando trabaja saca un portátil y teclea; Atlas señala al dar una orden, quien la recibe salta y quien entrega su informe levanta la mano. En la barra lateral, el chat y las fichas sale su cara, que también parpadea. Cuando hay un encargo en marcha, sea del chat o de una tarea automática, la energía fluye sin parar por la línea de lo que se está haciendo en ese momento (aunque el paso aún no haya terminado) y además reproduce sus eventos reales con partículas por las líneas: órdenes en azul, consultas en turquesa, informes en el color del agente y la respuesta y las piezas en ámbar; el agente que trabaja gira con un anillo y dice qué hace. En reposo hay un flujo suave de ambiente, y «Reproducir el último encargo» lo repite como animación.

## Tareas automáticas

Encargos que Atlas hace solo, cada día, cada semana o cada mes a una hora de Madrid. Cada ejecución crea una conversación «⏱ nombre · fecha» con el resultado. Vienen dos de ejemplo:

- Resumen semanal de novedades: cada lunes a las 08:00, Radar trae las 5 novedades de la semana y Musa propone 3 ideas.
- Informe mensual de la cuenta: el día 1 a las 09:00, Cifra compara el mes con el anterior y con los referentes, y el gasto de IA.

Se crean, editan, pausan, lanzan al momento y borran en la pestaña Equipo. Solo se ejecutan con el servidor en marcha (`npm start`): comprueba cada minuto si toca alguna, y si el PC estaba apagado a la hora prevista la hace una vez al arrancar. Se guardan en la tabla `agent_tasks` (`src/schedule.ts` calcula los horarios).

## Seguimiento

Cada paso de un encargo (modelo, herramienta, encargo, informe, revisión, reintento o error) se guarda con su duración y su coste. La pestaña lo enseña así (`public/js/seguimiento.js`):
- **Resumen** de los últimos 7, 30 o 90 días, contando hoy y en hora de Madrid: cuántos terminan bien, tiempo normal (la mediana), gasto y correcciones de Lupa. El periodo afecta a todo, también a la lista de encargos.
- **Gráficos**: encargos, gasto o tiempo de cada día; gasto, tiempo o intervenciones de cada agente; revisión de Lupa; y fiabilidad de las herramientas. Un fallo de herramienta es un intento que hubo que repetir o cambiar: no significa que el encargo fallara. Los encargos anteriores al seguimiento solo tienen totales.
- **Encargos**, con buscador y filtros (como máximo, los 200 más recientes). Al abrir uno se ve quién trabajó en cada momento, qué encontró Lupa, cada paso y lo que se hizo después de responder. El recorrido pone los pasos por orden y no cuenta las esperas: lo que se hizo a la vez sale seguido.

Los datos salen de `GET /api/seguimiento?dias=30` y `GET /api/runs/:id/eventos`. Los cálculos están en `src/panels.ts` y no usan IA.

## Instagram

La pestaña compara las cuentas guardadas (`public/js/instagram.js`): tamaño e interacción, el formato que le funciona mejor a cada una, crecimiento, ritmo de publicación y, en su ficha, mejores publicaciones, días y horas. Todo se calcula con los datos guardados, sin IA:
- La interacción son los «me gusta» y comentarios de cada publicación divididos entre los seguidores.
- Un formato o un hueco del horario necesita al menos 2 publicaciones para compararse. Si hay empate, no se dice que uno gane.
- El crecimiento solo aparece si hay un dato de hace 30 días o más, y dice desde qué fecha cuenta.
- En modo demo, las cuentas van marcadas como «De ejemplo» y la página avisa de que los datos son inventados.

Los gráficos de las dos pestañas están en `public/js/graficos.js`, sin librerías. Los valores que no se ven escritos están en el bocadillo (también con el teclado) o en «Ver los datos en una tabla».

## Copias de seguridad

El servidor hace una copia al día (al arrancar y cada hora mira si falta la de hoy) y también desde Equipo → Copias de seguridad (`src/backup.ts`):

- La base de datos entera (conversaciones, guiones, reglas, tareas…), comprobada antes de darla por buena. Se guardan las últimas 14.
- Los archivos nuevos o cambiados de `piezas/`, `conocimiento/` y `config/`, en la subcarpeta `archivos`. Lo que se borra aquí no se borra de la copia. De cada archivo se guarda solo la última versión.
- Las claves no se copian: están en las variables de Windows.

Por defecto van a `%LOCALAPPDATA%\Elevatec\copias-agentes`, **en el mismo PC**: sirven si se estropea la base o se borra algo, pero no si falla el disco. Para guardarlas en otro disco o en una carpeta sincronizada, usa `setx AGENTES_COPIAS "D:\Copias\agentes"` y cierra y vuelve a abrir la sesión de Windows. No puede estar dentro de la carpeta de los agentes. Una carpeta sincronizada sube a ese servicio las conversaciones y las piezas.

Para restaurar: cierra el servidor (`node src\server.ts`), guarda aparte los archivos `datos\agentes.db`, `agentes.db-wal` y `agentes.db-shm`, y quítalos de `datos`. Copia el `agentes-AAAA-MM-DD_HHMMSS.db` que quieras como `datos\agentes.db`. Si faltan archivos, cópialos desde `archivos\`. Después, vuelve a iniciar el servidor.

## Banco de pruebas

```bash
npm run banco
```

Pasa los 24 encargos de `evals/casos.json` al equipo y pone nota a cada respuesta con comprobaciones fijas (agentes usados, textos obligatorios o prohibidos, y si hay guion: su tamaño, sus textos y que sus datos tengan fuente) y un juez IA (GPT-5.5 si hay clave de OpenAI; si no, DeepSeek V4 Pro). Un caso aprueba con nota 4 o más y sin fallos fijos. Cuesta cerca de 1 $ (sobre todo por el juez) y tarda entre 4 y 7 minutos. Las notas cambian algo de una pasada a otra: un punto o un caso no demuestran por sí solos una mejora. Referencia del 29/11/2026: 22 de 24 y nota media de 4,58. El juez ve también los fragmentos de la biblioteca que consultaron los agentes.

- Usa una base aparte (`datos/evals.db`) con una copia de las reglas y ejemplos, así que no ensucia las conversaciones.
- Guarda el resultado en `evals/resultados/` y lo compara con la última pasada de la misma configuración.
- Opciones: `--modelo gpt-5.4-mini`, `--casos caption,noticias`, `--sin-lupa`, `--sin-aprendizaje`, `--juez deepseek-v4-pro`.

Doce casos nuevos salen de fallos reales (normas mal resumidas, datos sin fuente, listas largas, reels que se pasaban de duración, cambios sobre un guion ya hecho…). Los guiones se guardan y se comprueban, pero no se montan. El resumen también cuenta cuántos guardados se rechazan. Si aparece un fallo nuevo, añádelo como caso.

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
- `src/server.ts`: la web local. `src/guard.ts` comprueba que cada petición viene de la propia página: solo atiende a `localhost:PUERTO` o `127.0.0.1:PUERTO`, y los cambios tienen que venir de ese mismo origen y en JSON. Así, otra web abierta en el navegador no puede leer ni cambiar nada.
- `src/cli.ts`: la línea de comandos.
- `src/drafts.ts`, `src/evidence.ts` y `src/factcheck.ts`: guiones por aprobar, registro de fuentes y comprobación de datos.
- `src/pieces.ts`, `src/motion.ts`, `src/reels.ts` y `src/words.ts`: el montaje de carruseles y reels.
- `src/backup.ts`: las copias de seguridad.
- `src/store.ts`: el almacén (SQLite).
- `src/deepseek.ts`, `src/instagram-*.ts`, `src/radar.ts`, `src/web.ts` y `src/geo.ts`: los conectores. Al leer páginas (`src/web.ts`), se comprueba a qué IP apunta cada dirección, y también cada redirección: los agentes no pueden leer este PC ni la red local.
- `src/studio.ts`: vista previa en vivo, rehacer una parte, y estados y versiones de las piezas.
- `src/panels.ts`: cálculos para los gráficos de Instagram y Seguimiento.
- `public/`: la página. `index.html`, `app.css` y `js/`, que son scripts sin compilar y se cargan en orden (`app.js`, el último): comparten variables globales.

La misma lógica está en el panel actual, en la rama `agentes-marketing` de `schema-harmony-hub`. Al pasar a Vercel conviene partir de esta versión, que ya trae a Radar, Brújula y Cifra.
