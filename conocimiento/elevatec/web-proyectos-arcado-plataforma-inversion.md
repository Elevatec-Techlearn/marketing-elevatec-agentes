# De un Excel escrito a mano a una plataforma de inversión automatizada y blindada
Fuente: https://elevatectechlearn.com/proyectos/arcado-plataforma-inversion

Saltar al contenido principal
Todos los proyectos Inversión y finanzas personales · 2026 · ARCADO · inversor privado
0 fórmulas en la hoja de partida: el método solo existía en la cabeza del inversor
De un Excel escrito a mano a una plataforma de inversión automatizada y blindada
Convertimos el método de inversión de un inversor privado, que vivía en una hoja sin una sola fórmula, en un sistema propio: motor de reglas verificable, panel diario, avisos de mercado, laboratorio de simulación y una seguridad que atacamos nosotros mismos antes de darla por buena.
Ingeniería inversa de datos Desarrollo a medida Backtesting Ciberseguridad Diseño de producto
De problema a solución
01 · El reto El cliente llevaba años aplicando a mano un método disciplinado sobre una cesta de acciones.
Todo estaba en una hoja que rellenaba cada día: qué compraba, qué vendía y por qué. Funcionaba, pero dependía de su tiempo y no escalaba. Pedía tres cosas: que el método funcionara solo, poder probarlo en otros mercados antes de arriesgar capital y que nadie más pudiera acceder a su lógica. Y la hoja no tenía ni una fórmula: las reglas estaban solo en su cabeza.
02 · Lo que hicimos Primero entendimos el método mejor que la propia hoja.
Un lector a medida reconstruyó cada posición de apertura a cierre, cruzamos lo que el inversor decía que hacía con lo que hacía de verdad y documentamos cada regla con los datos que la demuestran, cuadrando con sus propios totales. Sobre eso construimos un núcleo de decisión puro, sin base de datos ni red, que usan a la vez la operativa diaria y el simulador: lo que se prueba es exactamente lo que se ejecuta. Lo que depende del criterio del inversor no se inventó como regla: el sistema lo detecta, lo propone y le deja la última palabra. Encima va un panel que sustituye a la hoja (cuadrante del día con el motivo de cada decisión, cartera, ejecuciones reales del broker, histórico exportable y cesta configurable), un vigilante de mercado que solo avisa y nunca opera, y un laboratorio de backtesting con comisiones, impuestos por país y dividendos, comparado siempre con comprar y mantener. La seguridad fue requisito de primer nivel: doble factor obligatorio, sesiones gestionadas en servidor, política de contenido estricta, bloqueo ante intentos repetidos y una batería de ataques que se ejecuta tras cada cambio. El algoritmo nunca sale del equipo del cliente.
Anatomía de la solución
Ingeniería inversa de datos
Desarrollo a medida
Backtesting
Ciberseguridad
Diseño de producto
Resultado 0
El proyecto por dentro
Resultados medibles
2FA Acceso blindado
Contraseña y código temporal, con bloqueo tras cinco intentos
1 Motor de reglas
El mismo para la operativa real y el simulador
Cuadra Con el histórico real
La reconstrucción coincide con los totales del cliente
0 Dependencias en el navegador
Menos superficie de ataque y carga instantánea
Servicios aplicados en este proyecto
Ingeniería inversa de datos Desarrollo a medida Backtesting Ciberseguridad Diseño de producto
Stack utilizado
Python
FastAPI
SQL SQLite
J Jinja
SVG SVG
JS JavaScript
Todos los proyectos
¿Hacemos algo así para ti?
Cuéntanos el reto. En una primera reunión analizamos si encajamos y cómo podríamos trabajar juntos.
Hablar con el equipo Ver más proyectos
¿Listo para trabajar juntos?
Agenda una reunión o cuéntanos tu proyecto. Te respondemos rápido y sin compromiso.
Agenda una reunión Cuéntanos tu proyecto
