# Diseño de setcraft

Fuente de verdad del diseño. Sale de la guía y la maqueta v23 del lavado de cara, aprobadas el 2026-12-26 y guardadas en el vault (`Proyectos/setcraft/Diseño/lavado-de-cara/`: `guia/`, `v23/`). Los valores están en `apps/web/src/style.css`. La maqueta es una referencia, no código que copiar. Lo que ni la maqueta ni esta guía cubren se diseña con sus tokens, componentes y voz; lo que la app hace y la maqueta no dibuja se conserva.

## Estado de la implementación

El lavado de cara llegó por cortes; lo que aún falta está en «Pendiente».

- **Hecho:** tokens, claro y oscuro según el sistema, transparencias según el sistema, anillo de foco, `public/theme.js`, anillos de fondo, header y menú, botones, diálogo (con su cristal), segmentado (en Cuenta), elección de apariencia en la cuenta (tarjeta «Apariencia»), cristal de las tarjetas (`glass-card`), pantallas de Acceso, Mis sesiones, Cuenta y Estado, esqueletos, rótulo de los botones de icono, movimiento reducido, notificaciones (`AppToast`), estados en la página (`.nbox` en `AppNotice`, línea fija en `SetLine`, el «No sabemos si se ha creado» de Crear y «Acceso retirado»), fila del nombre de la sesión con su acción principal y sus tres puntos, pantalla de Invitaciones, Crear (frase con tokens; desde 64rem, tarjeta de edición sobre el eje de la frase y fases en columna; por debajo, fases en filas y hojas inferiores), buscador de artistas, botón con progreso al crear, popularidad en tres palabras y canciones imprescindibles en Crear (`MustHavePanel`, su token y su marca en la sesión) y en la sesión («Añadir imprescindible», en los tres puntos y en cada hueco, con `MustHavePanel` en un diálogo; la notificación dice la fase y lleva «Deshacer»). Mover una canción (asa, teclado o «Más acciones», con «Mover a otra fase» en un diálogo) la deja «Fijada», se deshace desde la notificación y nada se recalcula mientras se lleva. El interruptor (`SwitchControl`) se usa en «Apariencia», en «Permitir canciones repetidas» y en «Fijar». La ficha de canción (`TrackDetail`) existe en su sitio provisional: desde 64rem bajo la gráfica, en la columna del resumen, donde ocupa el sitio del panel de pestañas y del estado «Lista exportada» (lo que está en curso o ha fallado sigue a la vista; hace scroll si no cabe; con menos de 52rem de alto, «Abrir en Spotify» comparte fila); por debajo, como mazo deslizable dentro de su fase (`TrackDeck`, `useSwipe`), con «N de M» y el aspa en la cabecera de la fase.
- **Gráfica de sesión** (`SessionGraph`) y Sesión en escritorio sin scroll de página (desde 64rem de ancho y 34rem de alto): columna de la gráfica al 42% y fases repartidas por minutos, con scroll en la lista abierta. La gráfica cede alto a lo que haya debajo hasta 180px. «Catálogo incompleto» va en la fila del nombre cuando la página no hace scroll (en móvil sigue sobre la gráfica); «La lista ya no está en Spotify» sigue en la columna.
- **Panel de pestañas** (`SummaryTabs`): bajo la gráfica desde 64rem, y la ficha abierta ocupa su sitio; por debajo es la página «Análisis», donde las pestañas también se cambian deslizando.
- **Sesión en móvil** (por debajo de 64rem): barra inferior (`SessionBar`) con sus dos páginas (`/sesiones/:id` y `/sesiones/:id/analisis`), flecha de volver, «atrás» del sistema por pasos (`useSetHistory`: la canción abierta va en `?cancion=`), «Volver a Análisis», gráfica que encoge, fases cerradas repartiendo la primera pantalla y desplazamiento a lo que se abre si no se ve entero (`useShrinkOnScroll`), y `viewport-fit=cover`.
- **De la ficha, pendiente con su pantalla:** la ficha del hueco (hoy es su tarjeta en la lista y el mazo lo salta).
- **Crear a Sesión** (`viewTransition.ts`): View Transitions entre fases, frase y fila del nombre, tarjeta abierta y gráfica, y botón y acción principal. Los nombres se dan solo mientras dura, para no cortar el cristal. Sin la API o con movimiento reducido, cambio directo.
- **Exportar, con límites:** la acción principal de la fila (escritorio) pasa a círculo con giro y, si va bien, a visto durante 1,1s; si falla, vuelve al reposo. Sin recuento de canciones (la app no lo recibe mientras exporta) y, en el móvil, sin botón: la acción está en el menú.
- **De Crear en escritorio, pendiente:** cifra rodante del dial, nombres y minutos de la tira con su animación, y la lista de elegidos como único scroll de la tarjeta de artistas (hoy hace scroll la tarjeta entera).
- **De las notificaciones, pendiente con su pantalla:** «Vetado» con «Deshacer» (hoy lleva «Ver vetos») y la línea de estado de la sesión en su sitio definitivo (cabecera de la sesión).
- **Se quedan en la página**, porque llevan una acción o un dato que no puede irse a los 5s: los fallos de exportación (también la exportación a medias, que además avisa), permiso y límite de Spotify, los fallos del buscador de artistas, lo que falla dentro de un diálogo y «la sesión había cambiado» cuando no se puede volver a cargar.

## Principios

1. **La sesión es el dibujo.** Las cinco fases se reconocen por el mismo color y nombre en Crear, en la gráfica y en las tarjetas. El resto es blanco, negro y gris.
2. **Una pantalla, no una página.** Desde 64rem, Crear y Sesión caben sin scroll: las cosas cambian de tamaño en lugar de empujar.
3. **Abrir no es navegar.** Fase y canción se abren en el sitio; la gráfica de toda la sesión no desaparece.
4. **Cristal con freno.** Un solo nivel de desenfoque; dentro de una tarjeta, rellenos planos. Todo funciona igual sin transparencias.
5. **El color es de las fases.** Las acciones son negras (claro) o blancas (oscuro). No hay color de marca.
6. **Se mueve lo que la persona ha tocado.** El movimiento explica de dónde sale cada cosa.

Además: el color nunca va solo (fase con nombre, aviso con «!» y texto, hueco discontinuo y texto), sin fuentes externas, sin carátulas, atribución y «Abrir en Spotify» por canción (en su ficha, no en la fila), y textos en `es.json` y `en.json`.

## Color

Tema en `:root[data-theme="light|dark"]`; transparencias en `:root[data-glass="on|off"]`.

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `--canvas` | `#e6e8ee` | `#0a0b10` | Fondo |
| `--surface` | `#fbfbfd` | `#1b1d25` | Superficie opaca |
| `--soft` | `rgb(16 18 30/.08)` | `rgb(255 255 255/.1)` | Relleno suave, carriles |
| `--hair` | `#c6c9d3` | `#343743` | Borde decorativo en opaco |
| `--ink` | `#101012` | `#f4f4f6` | Texto, línea de BPM, foco |
| `--muted` | `#3f404a` | `#c3c4ce` | Texto secundario (nunca directo sobre los anillos) |
| `--line` | `#6c6e78` | `#8b8d99` | Borde de control |
| `--solid` / `--on-solid` | `#101012` / `#fff` | `#f4f4f6` / `#101012` | Acción principal, selección |
| `--thumb` | `#fff` | `#3b3b42` | Sin uso |
| `--warn` / `--on-warn` | `#101012` / `#ffd84d` | `#ffd84d` / `#181200` | Aviso |
| `--danger` | `#a3122a` | `#ff8f9c` | Error y acción destructiva |
| `--alert` / `--on-alert` | `#ffd84d` / `#181200` | los mismos | El «!» de una notificación o una línea de estado |
| `--scrim` | `rgb(0 0 0/.5)` | el mismo | Velo de los diálogos |

### Fases

| Fase | Clase | Claro | Oscuro |
| --- | --- | --- | --- |
| Calentamiento | `p-warm` | `#3259d6` | `#8aa5ff` |
| Subida | `p-rise` | `#7a45d1` | `#bda2ff` |
| Reconocibles | `p-known` | `#b0246c` | `#ff86c2` |
| Pico | `p-peak` | `#a93b06` | `#ff9a5f` |
| Cierre | `p-close` | `#0b6b58` | `#55dcbd` |

El color de fase va en barras, línea de eje y filo de tarjeta (3px). No rellena tarjetas ni colorea texto.

### Cristal y opaco

| Token | Cristal claro | Cristal oscuro | Opaco claro | Opaco oscuro |
| --- | --- | --- | --- | --- |
| `--glass` | `rgb(255 255 255/.62)` | `rgb(24 26 34/.60)` | `--surface` | `--surface` |
| `--glass-in` | `rgb(255 255 255/.55)` | `rgb(255 255 255/.06)` | `#f3f4f7` | `#242732` |
| `--glass-strip` | `rgb(250 251 254/.86)` | `rgb(20 22 30/.86)` | `--surface` | `--surface` |
| `--rim` | `rgb(255 255 255/.75)` | `rgb(255 255 255/.13)` | `--hair` | `--hair` |
| `--lit` | `rgb(255 255 255/.95)` | `rgb(255 255 255/.26)` | transparente | transparente |
| `--depth` | `rgb(30 34 70/.16)` | `rgb(0 0 0/.45)` | transparente | transparente |
| `--soft` | el del tema | el del tema | `#dfe0e6` | `#2b2e39` |

- Tarjeta: fondo `--glass`, borde 1px `--rim`, `inset 0 1px 0 var(--lit)` y `--shadow-card`, `backdrop-filter: blur(N) saturate(1.4)`.
- Sin transparencias: **cero** `backdrop-filter` y cero `filter: blur` en animaciones. El fondo no cambia.
- No anidar desenfoques. No poner `view-transition-name`, `filter` ni `opacity` en el contenedor de un elemento de cristal: deja de ver el fondo.

### Fondo

Tres anillos concéntricos (`--rings`) en una capa fija detrás de todo, pintada una vez, sin animación.

| Anillo | Centro | Radios | Claro | Oscuro |
| --- | --- | --- | --- | --- |
| a | 88% 8% | 21 a 31vmax | `rgb(50 89 214/.26)` | `rgb(84 122 255/.32)` |
| b | 4% 62% | 14 a 23vmax | `rgb(122 69 209/.22)` | `rgb(160 110 255/.27)` |
| c | 66% 104% | 17 a 25vmax | `rgb(214 100 40/.22)` | `rgb(255 140 70/.25)` |

El texto que se apoya directamente en el fondo usa `--ink` (peor caso 7,4:1 en claro y 5,9:1 en oscuro).

## Tipografía

`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`. Sin fuentes externas. Cifras con `tabular-nums`. Sin versalitas ni monoespaciada. Mayúscula solo inicial.

| Token | px | Uso |
| --- | --- | --- |
| `--fs-11` | 11 | Atribución, eje, marcas pequeñas |
| `--fs-12` | 12 | Etiquetas, artista en fila, resumen de fase |
| `--fs-13` | 13 | Secundario, notas, barra de título de gráfica |
| `--fs-15` | 15 | Cuerpo (base) |
| `--fs-input` | 16 | Solo campos de texto (evita el zoom de iOS) |
| `--fs-17` | 17 | Nombre de fase, BPM en fila, resumen de sesión |
| `--fs-20` | 20 | Nombre de sesión en móvil, título de ficha, opción grande |
| `--fs-24` | 24 | Cifra destacada, fase alta |
| `--fs-28` | 28 | Cifra del dial, título de página |
| `--fs-36` | 36 | Nombre de sesión en escritorio |
| `--fs-44` | 44 | Frase de Crear en escritorio |

- Pesos: **400** cuerpo, **650** títulos, botones, nombres y etiquetas, **800** cifras del dial, frase y marca. En Windows y Android la fuente puede redondear 650 a 700.
- Interlínea: `1` cifras, `1.15` títulos y filas, `1.35` cuerpo, `2.3` (móvil) y `1.9` (escritorio) solo en la frase.
- Espaciado entre letras: `-.015em` títulos y botones, `-.035em` cifras y textos de 28px o más; el resto, 0.

## Espacio, tamaños y forma

- **Espaciado:** 2, 4, 6, 8, 10, 12, 16, 20, 24, 28px (`--sp-N`). En Tailwind son `0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7`. Dentro de una tarjeta, 12px; entre tarjetas, 3 a 8 en móvil y 6 a 20 en escritorio.
- **Controles:** 44px mínimo (`--control`); 48px filas del menú (`--control-xl`); 52px botón principal y header; 60px tokens de la frase en escritorio.
- **Radios:** 4 marcas y barras, 8 filas pequeñas y globo, 12 filas, notas y fases de la tira, **18 tarjetas**, 28 diálogo y popover, `999px` botones, chips, interruptor y campos.
- **Trazos:** 1 borde, 2 discontinuo (marca de hueco incluida) y separadores, **3 foco, filo de fase y línea de BPM**, 6 marca de la fase activa en el eje.
- **Sombras:** `--shadow-card` (`0 10px 30px -12px var(--depth)`), `--shadow-float` (`0 18px 50px rgb(0 0 0/.35)`) para popover, diálogo, toast y desplegable.
- **Desenfoque:** 20px tarjetas y flotantes en escritorio, 16px tira y lámina de móvil, 12px tarjetas en móvil, 8px en entradas animadas.
- **z-index:** 1 local, 2 desplegable y globo, 10 gráfica fija, 20 lámina, 21 nombre de sesión, 30 header y popover, 40 notificación; el diálogo usa la capa superior.
- **Puntos de corte:** 26rem (márgenes de 8px), 48rem (diálogo centrado, nombres largos de fase), **64rem** (escritorio), alto menor de 34rem (la página vuelve a hacer scroll).
- **Foco:** `outline: 3px solid var(--ink); outline-offset: 2px`; `-3px` dentro de contenedores que recortan. Solo al moverse con teclado: tras un clic o un toque se oculta (salvo en campos de texto), porque Safari lo pinta en lo que la app enfoca sola (`focusRing.ts`).

## Movimiento

Muelle `--spring` (lineal con rebote del 2%). Duraciones: 160ms contenido dentro de un control, 240ms color y pulsación, 320ms pestaña y ficha, 520ms tamaño, posición y Crear a Sesión.

- Pulsar: `scale(.95)` en botones, `.98` en filas.
- Contenido nuevo: 8px hacia arriba, escala .97 y desenfoque (sin desenfoque en opaco).
- Con `prefers-reduced-motion`, todo a 1ms y sin transiciones de vista.
- Notificación: entrada y salida simétricas (ver Notificaciones).
- Nada se mueve solo, salvo esqueleto, giro de carga y la notificación.

## Layout

**Sin scroll horizontal en ninguna caja** (fases, lista, cabecera, pestañas del panel, ficha, artistas): las columnas son `minmax(0, 1fr)`, los textos largos parten (`overflow-wrap: anywhere`), la lista toma el ancho de su caja (nunca un ancho fijo en px) y los chips de artistas pasan a otra línea.

Máximo 80rem. Márgenes laterales 16px (8px por debajo de 26rem). **Sesión en escritorio:** además, el contenido deja libre al menos 2.5rem a cada lado (`max-width: min(80rem, 100% - 5rem)`), para que el rótulo del asa quepa fuera de la tarjeta.

### Escritorio (64rem o más), sin scroll de página

```
[ header 52: marca ................................ secciones ]
Crear     | frase (1fr)      | control abierto (1fr) | fases 15rem |   separación 20
          | botón Crear      |                       | en columna  |
Sesión    [ nombre 36 y resumen ......................... Exportar ]
          | gráfica 42%            | fases, proporcionales a      |   separación 16
          | pestañas o ficha       | sus minutos (mínimo 52, +6)  |
          [ atribución ]
```

- **Scroll interno solo en la lista de la fase abierta.** El panel (pestañas y ficha) no hace scroll a partir de 1280x720: antes se reparte el alto, se compacta o se cambia la disposición. La página no hace scroll.
- Gráfica: alto `max(230px, min(46% del área, área - 346px))`, y cede lo que necesite el contenido más alto de las pestañas (el mismo para las cinco, para que no salte al cambiar), sin bajar de 180px. El resto es el panel.
- Fase abierta: **una sola columna siempre**, en todos los anchos. Crece con sus canciones hasta dejar las demás en 46px (52px si cabe sin eso); a partir de ahí la lista hace scroll dentro de la caja.
- **Si el panel no llega**, desde 64rem de ancho y 34rem de alto: «Revisar» y «Artistas» enseñan las entradas que caben y «Ver N más», que abre todas en un diálogo; que la sesión está exportada se dice en la pestaña «Exportar», no sobre el panel; y «Catálogo incompleto» va en la fila del nombre.
- **Panel compacto** por debajo de 880px de alto: pestañas de 44px, avisos en filas de 44px con interlínea 1.15, «Artistas» en dos columnas y la rueda de tonalidades a la medida del alto. 
- **Fase cerrada:** siempre dice con qué BPM y tonalidad se entra y se sale, mida lo que mida (la de Cierre suele ser la más baja y es el final de la sesión). Desde 96px, nombre 24px y datos en dos líneas; de 76 a 95, datos en una línea; por debajo de 76, todo en una sola fila. Cuando falta ancho se quita por este orden: energía, número de canciones, minutos; nunca «Entra» ni «Sale» (`@container` sobre la caja). Aire vertical mínimo: 6px en escritorio y 12px en móvil (salvo la fila única).

### Móvil y tableta (menos de 64rem)

- **Crear:** la frase, la sesión y «Crear sesión» en pantalla; cada control se abre en una hoja (ver «Crear en móvil»).
- **Sesión** hace scroll. Quedan fijos el header (48px), la fila del nombre (56px), la gráfica, que encoge de `clamp(180px, 34% de pantalla, 280px)` a 60px, y la barra inferior (65px más el área segura).
- Márgenes laterales: 8px hasta 26rem, 16px por encima, y nunca menos que `env(safe-area-inset-*)`. `viewport-fit=cover` en el `meta`.
- Fases cerradas: reparten el primer pantallazo, mínimo 76px. El análisis va en su propia página (ver «Barra inferior»).
- Al abrir algo, la página se desplaza solo si no se ve entero, dejando los 156px libres.

## Componentes

Todos: targets de 44px, foco visible, nombre accesible, textos en es/en.

### Botón (`.btn`)
- **Anatomía:** icono opcional de 20px (trazo 2) y texto, 650, píldora de 44px.
- **Variantes:** `solid` (principal, una por vista), `line` (secundaria), suave (`--soft`, en filas y chips), `round` (solo icono, con `aria-label`). `danger` (borde y texto o icono `--danger`; relleno solo al confirmar dentro del diálogo) para lo que borra o saca: «Quitar de la sesión», «Quitar el hueco», «Borrar sesión», «Vetar», «Revocar», «Retirar».
- **Estados:** foco, pulsado, `aria-disabled` (50%, sigue enfocable y explica por qué), `disabled` (35%).
- **No** usar un botón para ir a otra pantalla si es un enlace.

### Botón con progreso (`.morph`)
Reposo, carga (se cierra en círculo con giro), recuento («8 de 14»), hecho (check). Para crear y exportar (al exportar, sin recuento). El estado se anuncia con `aria-live`. No usar en acciones instantáneas. Alto 52; 44 en la cabecera de sesión, en móvil y en escritorio.

### Interruptor (`.switch`)
`role="switch"` y `aria-checked`, pista 52x30. Para algo que se aplica al momento (Fijar, Transparencias). No para elegir entre dos opciones con nombre.

### Segmentado (`.tabs`)
Radios con pulgar que se estira. El pulgar es `--solid` con texto `--on-solid`, como la sección activa. Para 2 o 3 opciones cortas y excluyentes (tema, idioma). No confundir con las pestañas del panel.

### Header, menú y roles
- Desde 48rem: marca y secciones reales en píldoras. Por debajo: marca y botón «Menú» de 44px.
- **Sección actual:** píldora rellena `--solid` con `--on-solid` y `aria-current="page"`; las demás, texto sin fondo. Lo mismo en el menú. Crear y una sesión marcan «Sesiones».
- **Menú:** `<dialog>` modal que entra por la derecha (20rem, máximo 86vw), filas de 52px. Foco en la sección actual, atrapado; cierra con Escape, con «Cerrar el menú», al tocar fuera o al elegir, y devuelve el foco al botón. Sirve también con la cabecera fija de Sesión.

| Persona | Secciones | Notas |
| --- | --- | --- |
| Propietario | Sesiones, Invitaciones, Cuenta | Número de cuentas por añadir junto a Invitaciones; en móvil, punto en el botón del menú y el número en su nombre accesible |
| Invitado | Sesiones, Cuenta | Sin Invitaciones (la ruta redirige) |
| Sin acceso iniciado | Ninguna: marca y Español / English | Sin Cuenta: el tema y las transparencias siguen al sistema |

`/estado` es pública y no está en la navegación.

### Apariencia (dentro de Cuenta)
- Tarjeta «Apariencia»: segmentado Claro, Oscuro, Sistema e interruptor «Transparencias» con «Desactívalas si notas la app lenta.». Deshabilitado si el navegador no puede: «Este navegador no puede mostrarlas.». No hay control en el header.
- Transparencias: activadas salvo `prefers-reduced-transparency`; la elección manda. Tres valores: sin elegir, sí, no.
- La apariencia se guarda en la cuenta (`PATCH /api/me/appearance` con solo lo cambiado, para no pisar lo elegido en otro dispositivo); en la pantalla de acceso no hay cuenta y sigue al sistema. Mientras hay sesión, el navegador conserva una copia para pintar sin parpadeo; se borra al salir, al caducar y al borrar los datos. Si no se puede guardar, se aplica aquí, se avisa y el siguiente cambio reenvía lo que quedó sin guardar.

### Frase y token (Crear)
Frase de lectura natural en la que cada dato es un botón con `aria-expanded` que abre su control. Token abierto: `solid`. La frase completa es el resumen; no se repite debajo. Cada idioma necesita su frase con huecos (`i18n-t`), no trozos concatenados. No usar para formularios con texto libre.

La popularidad va aparte, para que la frase no crezca: en escritorio, un token pequeño («Popularidad: media»); en móvil, una **segunda frase** solo con ella.

### Crear en escritorio (64rem o más)

- **Aire bajo la cabecera:** 12px, igual que el margen inferior. La columna de fases y la tarjeta de edición empiezan a la misma altura.
- **La tarjeta de edición va sobre el eje central de la frase** (de la primera palabra pulsable a la última) y **mide al menos lo que ella** (349px en los tamaños probados), así los bordes coinciden con el texto. El contenido va centrado dentro; en «Perfil», las dos opciones se reparten la altura; en artistas, el título y el buscador arriba y la fuente al pie.
- **Si pide más**, crece por igual hacia arriba y hacia abajo. Si un borde llega al final de la columna, sigue creciendo por el otro, y solo cuando ocupa toda la columna hace scroll dentro (en artistas, la lista de elegidos).
- **El eje no se mueve**, tampoco al buscar: al quitar elementos o vaciar la búsqueda, la tarjeta encoge y vuelve a su sitio. Sobre «Crear sesión» hay un hueco fijo para sus avisos («Creando…», «No sabemos si se ha creado», artista comprobándose): al salir no mueven la frase ni la tarjeta. En ventanas bajas, la frase hace scroll en su columna.
- **Transición:** altura y posición, 320ms, `cubic-bezier(.4, 0, .2, 1)`, con el contenido nuevo fundiendo en 240ms. También cuando el contenido cambia dentro del mismo editor. Sin animación al redimensionar la ventana ni con movimiento reducido.
- Los resultados de búsqueda de artistas ocupan su sitio dentro de la tarjeta, no flotan encima.
- El móvil no cambia (hojas inferiores).
- Vale para todos los editores: duración, perfil, BPM, artistas, popularidad y fase.

### Crear en móvil (menos de 64rem)
La lógica, la validación y los controles son los de escritorio; cambia dónde se ponen.

- **Pantalla:** frase principal a 24px (interlínea 2.05), segunda frase a 17px 650 con tokens de 15px y 44px de alto, la sesión como **cinco filas** (nombre, BPM previsto, minutos; mínimo 46px; se reparten el alto que sobra) y «Crear sesión» pegado abajo sobre `--canvas`, con el área segura.
- **Cabe sin scroll:** a 375x667, 375x812 y 390x844 se ven las cinco filas enteras (cuatro en techno) y «Crear sesión» debajo, también con 180 min y 20 artistas. A 375x667 las filas miden 60, 60, 60, 79 y 46px; con más alto crecen en proporción a sus minutos.
- **Segunda frase en una línea:** tokens con 8px de margen interior y sin margen a la derecha del párrafo; cualquier cambio de texto o de letra se vuelve a medir. A 320px puede partir en dos.
- **Hoja:** cada token y cada fila abre una hoja inferior **igual que la de un diálogo** (cristal fuerte `--glass-strip`, radio 28 arriba, 20px de aire, título de 20px, aspa con borde; máximo `min(72dvh, 34rem)`, velo al 50%). Toma la altura de su contenido al abrirse y la conserva hasta cerrarse (se recalcula si cambia la ventana); lo que crezca después hace scroll dentro, y un error o aviso nuevo se desplaza hasta verse. La del buscador de artistas usa siempre el máximo. El título y **el aspa arriba a la derecha** no se mueven: solo hace scroll el contenido. Dentro no hay segunda tarjeta ni rótulo repetido. Es un diálogo modal: el resto queda `inert`, el foco va al título y al cerrar vuelve a lo pulsado; cierra con el aspa, Escape, tocar el velo o el mismo token. En la app, `<dialog>`.
- **Teclado del teléfono** (buscar artistas): la hoja sube por encima de él y el campo queda arriba. `interactive-widget=resizes-content` en el `meta`.
- **Menos de 3 artistas:** tocar «Crear sesión» abre la hoja de artistas con el buscador enfocado y sale la notificación «Elige al menos 3 artistas» (arriba, nunca sobre «Crear»).
- **Chips de artistas** en varias líneas, sin scroll horizontal; los nombres largos parten.

### Popularidad
Un deslizador continuo de 0 a 100 (por defecto 50) con **tres palabras**; no se enseña el número.

| Valor | Palabra |
| --- | --- |
| 0 a 33 | baja |
| 34 a 66 | media |
| 67 a 100 | alta |

- La palabra es la misma en el token de la frase, en `aria-valuetext`, en el deslizador general y en el de cada fase, y en el resumen de la fase («30 % de la sesión, 126 a 129 BPM, popularidad media.»), que es el nombre accesible de cada fila o tramo.
- Bajo el deslizador, «Baja», «Media» y «Alta»; la actual en `--ink` y 800 (las otras en `--muted`), así se ve la escala y en qué zona se está. Sustituye a «Poco conocidas» y «Muy conocidas», que mezclaban dos vocabularios. Claves: `popularityWords.low|mid|high`, `littleKnown`, `midKnown` (nueva), `veryKnown`.

### Dial (duración, BPM)
Nombre, menos, cifra rodante de 28px, más y deslizador nativo (`aria-valuetext` con unidad). Pasos: 5 min y 1 BPM. Atajos de duración con `aria-pressed`. Fuera de límites se ajusta al límite.

### Elección (perfil)
Radios como tarjetas: nombre 20px y «Empieza en N BPM». Elegida en `solid`.

### Buscador de artistas y chips
- Campo píldora con lupa y giro. Por debajo de 64rem los resultados caen por encima de los elegidos (superficie opaca) sin mover nada; desde 64rem ocupan su sitio en la tarjeta.
- Resultado: nombre, «Abrir en Spotify», «Añadir» (comprobando, «Añadido»).
- Estados: buscando, con resultados, sin resultados, error con reintento, menos de 3 artistas (botón Crear `aria-disabled` y aviso; en móvil, ver «Crear en móvil»).
- Chip: nombre y quitar de 44px; al quitar, el foco pasa al siguiente.
- Límite de búsquedas y permiso retirado: estado en la página (textos de la app; no dibujados dentro del buscador).

### Tira de fases
Segmentos proporcionales, con nombre (abreviado en móvil) y minutos. Cada segmento es un botón que abre los ajustes de la fase: parte, BPM, popularidad y «Quitar la fase», con «Recuperar» bajo la tira. En columna desde 64rem; en móvil, filas (ver «Crear en móvil»). La fase con 0 minutos desaparece.

### Gráfica de sesión
- Barras de energía por canción con color de fase, línea de BPM en `--ink` con halo, eje con nombre de fase, hueco discontinuo.
- Fase abierta: fondo `--soft`, resto de barras al 20% y línea al 30%, nombre de fase en el título con su rango.
- `role="slider"`: ratón, dedo y flechas recorren; Intro abre la canción. Globo con BPM, tonalidad y título (debajo de la gráfica en móvil, nunca tapado por el dedo).
- **Marcas bajo las barras**: «!» en círculo `--warn` si el salto anterior es forzado; «?» en cuadrado con borde si falta BPM o tonalidad. Se distinguen por signo y forma. Fila de 12px que se mantiene en la tira encogida; atenuadas fuera de la fase abierta. Leyenda en escritorio; la pestaña «Revisar» y las filas dicen lo mismo con texto.
- Canción sin BPM corta la línea. **Sin energía:** barra rayada y discontinua al 30%, energía «?», con «Rayada: sin energía» y su muestra en la leyenda.
- La escala de la línea va de 119 a 133 alrededor del BPM elegido y se amplía si una canción corregida o cambiada se sale.
- No usar como única vía: las filas dan lo mismo en tamaño completo (en móvil las barras miden menos de 44px).

### Tarjeta de fase
- Cerrada: nombre, marcas (aviso, hueco), minutos y canciones, y si hay sitio «Entra», «Sale» y «Energía».
- Abierta: cabecera con rango de BPM y lista. Toda la cabecera es el botón (`aria-expanded`). En escritorio, con la tarjeta por debajo de 36rem se quita el número de canciones para que la cabecera no se recorte.
- **Cuando no cabe:** borde desvanecido abajo (y arriba cuando ya se ha bajado) sobre la fila cortada y la barra fina. **Nunca un botón** «más abajo» o «sigue». La canción abierta, también desde un aviso o con el teclado, y el hueco al mover con teclado se desplazan hasta verse; al arrastrar cerca de un borde, la lista avanza. La página no se mueve.
- **Barra de desplazamiento** (fases, panel y ficha): 4px, `--ink` al 25%, sin carril, radio completo (`scrollbar-width: thin` donde no hay `::-webkit-scrollbar`).

### Fila de canción
Posición, título y artista, cambio de BPM, BPM (17px 800) y Camelot. Estados: normal, aviso (píldora `--warn` con «!»), sin datos («?» y texto para lector), hueco (discontinua), seleccionada (`solid`, `aria-current`). En dos columnas, BPM sobre tonalidad y solo se ve el cambio si hay aviso.

**Una columna.** No hay salto a dos columnas en ningún ancho. El orden del DOM es el de la sesión; con teclado, arriba y abajo mueven una posición y pasan a la fase vecina en los extremos.
Marcas: «Fijada» rellena, «Imprescindible» y «Corregido por ti» con borde, junto al artista. Una imprescindible no lleva «Fijada»: ya no cambia al regenerar. **La fila es una tarjeta** (`--glass-in`, filo `--rim`, radio 12) con dos controles dentro: a la izquierda el botón que abre la canción (todo el ancho libre) y a la derecha el asa (tres rayas, 44px, en `--muted`, cursor de mano y su propio fondo al pasar el puntero). El asa nunca abre; el resto nunca arrastra. Seleccionada: la tarjeta entera en `--solid`, **una sola forma**: el botón de dentro va sin fondo y la tarjeta sin filo, para que no haya escalón junto al asa.

### Detalle y ficha
- **Orden de arriba abajo** (escritorio y móvil), cada grupo separado 16px (8px por debajo de 736px de alto), con 16 a 20px de aire interior:
  1. **Primera línea (escritorio):** «Fase, N de M» en `--muted` y, a la derecha y **en la misma línea**, «Más acciones» (tres puntos) y el **aspa** en la esquina. En móvil no hay esta línea: los tres puntos van junto al título y el aspa está en la cabecera de la fase. En escritorio con menos de 52rem de alto, «Fase, N de M» solo se lee y los dos botones van junto al título (20px), para que la ficha quepa.
  2. Quién: título (24 a 28px; 20px en móvil), artista (15px) y sus etiquetas.
  Entre «Quién» y las cifras va el **voto**: «Me gusta» y «No me gusta» a partes iguales, con icono y texto, `aria-pressed` (pulsado, `--solid` e icono relleno; volver a pulsar lo quita) y una línea de ayuda (12px `--muted`) que en escritorio con menos de 52rem de alto solo se lee, igual que la ayuda de «Fijar». En escritorio, por debajo de 54rem de alto, los grupos se separan 8px. En la fila queda una marca con borde (pulgar relleno y texto para lector). Votar no recalcula nada.
  3. Cifras: BPM, Tonalidad y Energía en tres columnas iguales, rótulo encima, separadas por una raya `--hair`.
  4. Entrada: nota con «Desde «anterior»» y lo que pasa. Siempre está, para que la ficha no cambie de alto.
  5. Acciones, tras una raya y sobre la misma superficie que el resto (sin banda ni fondo propio, sin quedarse pegadas), con botones de 15px en los dos tamaños: «Fijar» con su ayuda a la izquierda (en una imprescindible, en su lugar, «No cambia al regenerar» con un visto, que no es un control), «Alternativas» y «Abrir en Spotify». En móvil, la ficha de una imprescindible separa sus grupos 12px.
- **No hay papelera en la ficha:** «Quitar de la sesión» vive en los tres puntos, con «Vetar canción o artista», tras una raya, las dos en `danger`. Así el aspa nunca tiene al lado algo que borre. El **hueco** no tiene tres puntos: lleva el botón «Quitar el hueco» (`danger`, con papelera) al pie, junto a «Cambiar ajustes».
- **Ayuda de «Fijar»:** «No cambia al regenerar», 12px `--muted`, bajo el interruptor y unida a él con `aria-describedby` (en escritorio con menos de 52rem de alto solo se lee). La ficha no hace scroll por ella (a 1024x700, 1280x640 y en móvil).
- **Fijar no recarga nada:** cambian el interruptor y la etiqueta de esa canción (ficha y fila). Sin volver a montar la ficha ni la lista, sin animación de entrada y conservando scroll y foco; igual al desfijar. En Vue: estado reactivo por canción, sin `key` que dependa de `pinned`.
- **Superficies iguales en móvil y escritorio:** la ficha no tiene fondo propio distinto del panel o tarjeta donde va; todas las aspas son el botón redondo con borde (también en la cabecera de la fase en móvil y en las hojas de «Crear»).
- **Sin flechas de anterior y siguiente**: se cambia pulsando otra canción de la lista o su barra; con el foco en la ficha, las flechas del teclado también.
- **Móvil:** dentro de la fase, como mazo deslizable con las vecinas asomando. Sin flechas a la vista; para teclado y lector quedan «Anterior» y «Siguiente», que aparecen al recibir foco.
- Hueco: «Sin canciones que encajen», nota «Qué falta», «Añadir imprescindible» (va a ese hueco, aunque salte el BPM) y «Cambiar ajustes».
- Quitar: inmediato con «Deshacer» en toast, sin diálogo.
- «Alternativas» (diálogo con candidatas y «Usar») y «Más acciones», los tres puntos (Subir, Bajar, Mover a otra fase, Corregir BPM y tonalidad; Quitar de la sesión y Vetar, en rojo). Vetar pregunta canción o artista y se deshace desde el toast o desde Cuenta.
- Mover: ver «Reordenar».

### Reordenar
Canciones dentro de una fase y entre fases. El hueco sin canciones no se arrastra; se puede quitar.

- **Asa:** `.grip` de 44px a la derecha de la fila, `touch-action: none`. El arrastre empieza solo ahí (a partir de 4px): tocar la fila abre la canción, deslizar la ficha cambia de canción y el resto de la pantalla hace scroll. Tocar el asa sin moverla no hace nada.
- **Mientras se arrastra:** la fila sigue al dedo o al ratón (`--shadow-float`), en su destino queda `.hole-li` discontinuo con «Fase, posición N» y las demás filas se apartan en 240ms (sin movimiento reducido, de golpe).
- **Otra fase:** al pasar sobre una fase cerrada se marca con borde discontinuo; soltar ahí la deja en el extremo por el que se entra (al principio si baja, al final si sube). Mantener 600ms la abre; en móvil la página se ajusta para que la fase quede bajo el dedo. Para abrir otra hay que mover antes 24px.
- **Bordes:** en móvil la página avanza al acercarse a 56px de la cabecera fija (header, nombre y gráfica) o a 48px del borde inferior; en escritorio avanza la lista abierta.
- **Cancelar:** Escape, soltar fuera de las fases (incluidos cabecera, gráfica y panel) o perder la ventana. La fila en la mano dice «Suelta para cancelar».
- **Al soltar:** notificación «Movida a {fase}. Queda fijada.» (misma fase: «Movida a la posición N. Queda fijada.»; una imprescindible no lleva «Queda fijada») con «Deshacer». El título, la posición y los saltos forzados van en texto solo para lector de pantalla.
- **Mientras se arrastra no se recalcula nada** (ratón, dedo y teclado): ni panel, avisos, gráfica, marcas, rango, entrada y salida ni recuentos; se actualizan una sola vez al soltar y cancelar no cambia nada. Abrir una fase al pasar por encima solo abre su lista y la **resalta** en la gráfica y el eje: el panel y el título de la gráfica no cambian. Regla de implementación: la posición provisional es estado de la interfaz, no de la sesión; la sesión (y lo que se deriva de ella) se escribe al soltar.
- **Teclado:** Intro o espacio en el asa coge; flechas mueven, pasando a la fase vecina en los extremos; Intro suelta; Escape o Tab cancelan. Cada paso se anuncia con `aria-live`.
- **Sin arrastrar:** «Más acciones» en la canción: «Subir», «Bajar» (en el extremo, «Subir a Subida») y «Mover a otra fase» (fase y «al principio» o «al final»).
- **Recalculado:** saltos forzados, marcas, gráfica, entrada y salida, rango de BPM, recuento y minutos de cada fase. Los minutos salen de la duración real.
- **Fase vacía:** no desaparece: «0 min, 0 canciones», cerrada «Sin canciones. Arrastra una aquí o usa «Más acciones» en otra canción.», abierta un marco discontinuo. **Fase larga:** su caja crece hasta el máximo y después hace scroll propio en escritorio.
- **Fijada:** mover una canción a mano (arrastre, teclado, «Subir», «Bajar» o «Mover a otra fase») la deja «Fijada»; soltarla donde estaba, no. «Deshacer» devuelve también el estado anterior. Una imprescindible no recibe la marca y se puede mover a cualquier fase.
- **Implementación:** con `sortablejs` hay que comprobar el destino sobre fase cerrada, la apertura con retardo, el margen de la cabecera fija y el teclado, que la librería no da.

### Pestañas del panel
Cinco cifras que son las pestañas: Revisar, Tempo, Tonos, Artistas, Exportar (`tablist` con flechas, Inicio y Fin; deslizable en móvil). Altura fija en escritorio. **Habla siempre de toda la sesión:** abrir, cerrar o cambiar de fase no lo vuelve a dibujar, no lo anima y conserva pestaña y posición; también al volver de una ficha. Se ha quitado el atenuado de lo que no era de la fase abierta (la fase abierta ya se ve iluminada en la gráfica). Implementación: el panel no depende del estado «fase abierta» y no se desmonta al abrir la ficha (`v-show` o `KeepAlive`). No añadir una sexta pestaña: no cabe a 375px.

### Barra inferior (sesión en móvil)
Por debajo de 64rem la sesión tiene dos páginas: **Fases y canciones** (`#sesion`) y **Análisis** (`#sesion/analisis`: Revisar, Tempo, Tonos, Artistas y Exportar). «Análisis» no lleva la gráfica: gana unos 240px. Escritorio no cambia.

- Fija, superficie opaca con filo superior. Dos enlaces de 52px de alto y media pantalla de ancho, **solo iconos** de 24px; la actual, en píldora `--solid` de 64x44 con `aria-current="page"`.
- Nombres accesibles: «Fases y canciones» y «Análisis, 4 por revisar».
- **Contador** sobre el icono de Análisis: las entradas de «Revisar» (saltos forzados, huecos y canciones sin BPM o tonalidad). `--warn` con anillo de 2px `--surface`; a cero no se muestra. Se actualiza al soltar, no durante el arrastre.
- No tapa nada: `padding-bottom` y `scroll-padding-bottom` de `--bar` (65px + `env(safe-area-inset-bottom)`), avance automático del arrastre por encima de ella y un control enfocado se desplaza hasta quedar visible.
- Cada página tiene URL y recuerda su scroll. No se cambia deslizando.
- **Del aviso a la canción:** abre la fase y la ficha en la otra página y muestra «Volver a Análisis».

### Volver a Sesiones (móvil; escritorio usa «Sesiones» del header)
- **Flecha de 44px junto al nombre**, nombre accesible «Volver a Sesiones». Va a la lista aunque haya canción o Análisis abiertos, deshaciendo la historia de la sesión. Con enlace directo, sustituye la entrada.
- **«Atrás» del sistema**, con esta historia: lista → sesión → Análisis o canción abierta. Desde una canción, cierra la ficha; desde Análisis, vuelve a las fases; desde una canción abierta desde un aviso, vuelve a Análisis; desde la sesión, a lo anterior (la lista). Abrir una fase no añade historia. Cambiar de canción en la ficha tampoco.
- Sin gestos propios: chocarían con el mazo de canciones, el arrastre, la gráfica, «tirar para recargar» y el «atrás» del borde.

### Botones: icono o texto
Icono solo cuando el dibujo es inequívoco y la acción se puede cerrar o deshacer. Todo botón de icono mide 44px y tiene nombre accesible.

**Rótulo** (escritorio, al pasar el puntero o enfocar con teclado; nunca en táctil): uno solo para toda la app, en la **capa superior** (`popover="manual"`) y colocado por script, porque el cristal y las transiciones crean contextos de apilamiento que taparían un rótulo en CSS. Debajo del control y dentro de la pantalla (arriba si no cabe); el del asa, **a la derecha**. Los diálogos son `<dialog>` modales (`showModal`), nunca capas con `z-index`.

| Botón | Forma | Criterio |
| --- | --- | --- |
| Cerrar ficha, fase, hoja, diálogo, menú, aviso | aspa | universal |
| Quitar un hueco | texto «Quitar el hueco» con papelera | es la única acción de la ficha que borra |
| Quitar una canción | en los tres puntos, con texto | junto al aspa se confundían |
| Más acciones (canción, sesión) | tres puntos | universal |
| Volver | flecha | universal |
| Anterior, siguiente | sin botón | la lista ya lo hace; en móvil, deslizar |
| Mover | tres rayas (asa) | habitual en listas |
| Fijar | interruptor con texto y ayuda | un candado o chincheta no dice que sobrevive a regenerar |
| Alternativas | texto | dos flechas se leen como reordenar o repetir |
| Exportar, Abrir lista en Spotify | texto (con el icono oficial cuando exista) | hay que decir adónde va |
| Quitar veto | texto | no borra nada: devuelve la canción |
| Cancelar, confirmar, Borrar sesión, Vetar, Revocar, Retirar | texto | decisiones que hay que leer |

### Diálogo
`<dialog>` modal: hoja inferior (radio 28 arriba) y centrado de 26rem desde 48rem. **El aspa va siempre en la esquina superior derecha** (diálogos, hojas, menú, ficha y fase), también cuando el título o el texto ocupan varias líneas. **Una sola forma de cerrar:** el aspa del título (nombre accesible «Cerrar»), Escape y tocar fuera. Una hoja que solo ofrece opciones (acciones de la sesión o de una canción, alternativas) no tiene botón de texto al pie. Una que confirma tiene botón principal y «Cancelar». Ocupado: no se puede cerrar. Para exportar, actualizar la lista, regenerar, renombrar, borrar, vetar, corregir, alternativas y más acciones. No para avisar de un resultado.

### Notificaciones
**Un solo componente para todo lo que avisa de algo que acaba de pasar**, igual en móvil y en escritorio.

- **Superficie:** `--solid` con texto `--on-solid`, radio 18, `--shadow-float`, mínimo 52px. Ancho: el de la pantalla menos 8px a cada lado, máximo 32rem; desde 64rem, `min(32rem, 100vw - 42rem)` para no pisar la navegación.
- **Posición:** **arriba y centrada** en los dos tamaños (8px más el área segura en móvil, 2px en escritorio), por encima de la barra de la app.
- **Anatomía:** marca a la izquierda (visto; «!» oscuro sobre amarillo `#ffd84d` en error y atención, igual en los dos temas; giro en progreso), texto en 13px (título 650 y explicación 400, o una sola frase 650) y, como mucho, **una** acción en botón invertido de 44px. Todo en la misma fila y **centrado en el mismo eje**, con 4px arriba, abajo y a la derecha del botón.
- **«Deshacer»:** por debajo de 64rem, botón redondo de 44px con el icono de deshacer y nombre accesible «Deshacer»; desde 64rem, el texto.
- **Sin aspa.** Se va sola. Para quitarla antes: **Escape** o **deslizar hacia arriba**. El aspa de la esquina sigue siendo la norma de lo que se cierra (diálogos, hojas, menús, ficha y fase); una notificación no se cierra, pasa.
- **Tiempo: 5s todas**, sin excepción. La de progreso dura lo que la operación. Se **para** con el puntero encima, mientras se mantiene pulsada y con el foco dentro, y sigue con lo que quedaba.
- **Una a la vez:** la nueva sustituye a la anterior (la de progreso se queda debajo hasta que termina).
- **Entrada y salida:** entra bajando 12px y apareciendo, con `--spring`, 320ms; sale subiendo 12px y desvaneciéndose, 320ms, `cubic-bezier(.4, 0, .6, 1)`. Es la misma salida al cumplirse el tiempo, con Escape, al deslizar (desde donde la deja el dedo), al pulsar «Deshacer» y al sustituirla; la que sale queda debajo de la que entra, sin recibir pulsaciones (`inert`), y el nodo se quita al acabar. Con movimiento reducido, solo un fundido de 160ms.
- **Accesibilidad:** el contenedor es `role="status"` (`aria-live="polite"`), los errores llevan `role="alert"`; el tipo no va solo en color. Al irse con el foco dentro, el foco vuelve a «Más acciones» o al título.
- **Texto corto** por debajo de 75rem (incluido el móvil).

| Notificación | Tipo | Acción | ¿Se pierde algo a los 5s? |
| --- | --- | --- | --- |
| «Canciones cambiadas. Transiciones recalculadas.» | hecho | | no |
| «“X” quitada», «Vetado: X» | hecho | Deshacer | **sí**: no hay otra forma de devolver la canción a su sitio |
| «Movida a {fase}. Queda fijada.» (misma fase: «Movida a la posición N. Queda fijada.») | hecho | Deshacer | **sí**: volver al orden exacto y a sin fijar pasa a ser a mano |
| «Cambiada por “X”», «Guardado. Transiciones recalculadas.», «“X” borrada», «Ya no está vetado: X», idioma cambiado | hecho | | no |
| «Elige al menos 3 artistas» | atención | | no: la hoja de artistas lo dice |
| «Lista creada en Spotify» | hecho | | no: queda «Abrir lista en Spotify» |
| Buscando canciones | progreso | | dura la operación |
| Exportación a medias | error | | **sí**: cuántas van. Queda «Reintentar exportación» |
| No se ha podido crear (catálogo, error) | error | | **sí**: el motivo. Los ajustes y «Crear sesión» siguen |
| Límite diario | atención | | **sí**: el límite; vuelve a salir al pulsar «Crear sesión» |
| La apariencia no se ha guardado; no se ha podido salir; la invitación ha fallado | error | | **sí**: el motivo |
| No se ha confirmado el borrado de tus datos | error | | **sí**: que hay que comprobar si siguen ahí |

Textos cortos: «14 canciones. Lista para rekordbox.»; «Exportación a medias», «Van 8 de 14. No se duplica.»; «Buscando canciones…», «Se quedan las fijadas.».

### Estados en la página (no son notificaciones)
Forman parte del contenido y se quedan donde están, con `.nbox` (filo izquierdo de 3px; error con título `--danger`; atención con título en píldora `--warn`):
- **Estado de la sesión, en una línea fija** (`.setline`) con «!» y sin botones (en móvil, entre la cabecera y las gráficas; desde 64rem, dentro de la fila de la cabecera, para no quitar alto a la ficha): «La lista ya no está en Spotify. Parece que la borraste.» (desaparece al exportar otra vez; la acción es la de la fila o el menú, no se repite) y «Catálogo incompleto. Esta sesión se hizo sin canciones de: {artistas}.». No va fija al hacer scroll en móvil.
- **No saber si la sesión se ha creado**, en «Crear», encima de «Crear sesión»: «No sabemos si se ha creado. Mira tus sesiones antes de repetir.» con «Ir a mis sesiones». Se quita al salir de «Crear» (ya lo has mirado) y al volver a pulsar «Crear sesión». En móvil, las cinco fases siguen a la vista (a 375x667 bajan hasta 46px).
- **Acceso retirado**, en «Invitaciones», bajo el título: «Acceso de «{nombre}» retirado. Sus datos se han borrado. Quita también su cuenta en el panel de Spotify para liberar la plaza allí.» con «Abrir el panel de Spotify». La persona ya no sale en la lista. Se queda mientras sigas en «Invitaciones», porque la app no puede saber si la has quitado del panel; se quita al salir o al retirar otro acceso. Al retirar, el foco va a la línea.
- Carga fallida o inexistente con «Volver a cargar» (lista de sesiones, sesión, invitaciones, vetos), «La base de datos no responde» en Estado.
- Invitación no válida en la pantalla de acceso, «Sin plazas» en Invitaciones, invitación creada con su enlace para copiar.
- Errores de campo (`.ferr`) y `.note` de la ficha.

Los diálogos preguntan; nunca avisan de un resultado.

### Carga, vacío y error
- Carga: esqueletos `--soft` con la forma de lo que llega y `role="status"`.
- Sesión que no carga o no existe: título, «Sigue guardada» y «Volver a cargar» o «Ir a mis sesiones».
- Vacío: tira de fases de ejemplo, frase y acción.

### Campo de texto
Píldora de 44px, borde `--line`, texto de 16px, etiqueta siempre visible. Error con `aria-invalid`, borde `--danger` de 2px y mensaje debajo.

### Desplegable (`.sel > select.field`)
Para listas cortas de valores (posición, tonalidad). `appearance: none`, 48px de margen derecho y flecha propia de 8px a 20px del borde (`.sel::after`, sin eventos, en `--ink`). La flecha nativa quedaba pegada a la curva de la píldora. La lista desplegada sigue siendo la del sistema.

### Pantallas de cuenta y acceso
Acceso, Mis sesiones, Cuenta, Invitaciones y Estado: columna de 28rem (Mis sesiones, rejilla de 2 desde 48rem), tarjetas de cristal, un solo botón `solid`, tira de fases como identidad en acceso, lista y vacío. Plazas: lleno, rayado y vacío. Estados de invitación y de servicio con forma y texto. Cuenta: Idioma, Apariencia, Tus votos (tres a la vista y «Ver N más»; «Quitar voto» con «Deshacer» mientras la canción siga en alguna sesión), Canciones y artistas vetados (con «Quitar veto»), Este dispositivo y Tus datos.

### Fila del nombre y acciones
Bajo el header, una raya de 1px `--line` y la fila sobre el fondo, sin banda ni tarjeta. Nombre y resumen a la izquierda (una línea cada uno, recortados con puntos suspensivos).

**Cada acción tiene un solo sitio en cada estado: en la fila o en los tres puntos, nunca en los dos.**

- **Escritorio:** **una** acción principal de Spotify (`solid`, 15rem) y «Más acciones de la sesión» (tres puntos, los últimos, arriba a la derecha). Los tres puntos abren un **menú desplegado bajo el botón** (20rem, sin velo); en móvil, hoja inferior.
- **Móvil:** solo los tres puntos, con todo dentro; la principal va primera y en `solid`, con su línea de ayuda.

| Estado | Fila (escritorio) | Tres puntos (escritorio) |
| --- | --- | --- |
| Sin exportar, o la lista ya no está | «Exportar a Spotify» | Cambiar nombre, Regenerar lo no fijado, Borrar sesión |
| Exportada, sin cambios | «Abrir lista en Spotify» | «Actualizar en Spotify» y lo anterior |
| Exportada, con cambios en canciones u orden | «Actualizar en Spotify» | «Abrir lista en Spotify» y lo anterior |
| Exportación a medias | «Reintentar exportación» | lo de sin exportar |

El lápiz y «Regenerar» ya no están en la fila.

**Cambios desde la exportación:** son las canciones y su orden frente a lo último enviado entero. Si los hay, el aviso dice «La lista no tiene los últimos cambios». Las exportaciones anteriores a que se guardara lo enviado se tratan como «sin cambios». Con la exportación a medias, «Abrir lista en Spotify» queda además en los tres puntos. Cualquier fallo que se pueda reintentar pone «Reintentar exportación» como acción principal. Sin recuento «6 de 14».

- **Fija al hacer scroll (móvil):** header y fila comparten una lámina de `--glass-strip` (opaca sin transparencias) que solo aparece al desplazar; la raya se mantiene.
- Mis sesiones, Cuenta, Invitaciones y Estado: la misma raya y el título (y su acción) debajo.
- **«Borrar sesión» vive solo en los tres puntos de la sesión**, en móvil y en escritorio: última entrada, tras una raya de 1px y 12px de aire, en `danger`, con diálogo de confirmación. No hay botón al pie de la página; el pie lleva solo la atribución.

### Exportar a Spotify
Crea o sustituye una lista en la cuenta de la persona: **no comparte nada**. Sin icono de compartir, sin flecha saliendo de una caja y sin el menú de compartir del sistema. El texto dice siempre «Spotify».

| Estado | Móvil (dentro de los tres puntos) | Escritorio |
| --- | --- | --- |
| Sin exportar | «Exportar a Spotify», «Crea una lista privada en tu cuenta» | «Exportar a Spotify» |
| Ya exportada | «Actualizar en Spotify», «Sustituye tu lista privada» (confirma antes), y «Abrir lista en Spotify» | según haya cambios (ver la tabla de la fila) |
| En curso | sin botón propio: el aviso de estado en la página | el mismo botón, en círculo con giro |
| Hecho | notificación | visto 1,1s en el botón y notificación |
| Error a medias | aviso, y «Reintentar exportación» en los tres puntos (completa la misma lista) | aviso, y «Reintentar exportación» en la fila |

«Abrir lista en Spotify» queda disponible después de exportar; no depende de la notificación.

**Marca de Spotify** (`SpotifyLogo`): el logotipo completo oficial (`src/assets/spotify/`, sin tocar los archivos), negro en claro y blanco en oscuro, de 72px de ancho (mínimo de sus normas: 70) y con al menos media altura de aire (`gap-3`). Sin redibujar, recolorear, deformar ni girar; nunca dentro de una frase, un botón, una fila ni sobre una imagen. **Uno por bloque:** pie y ficha de la sesión, buscadores de artistas y de imprescindibles, «Alternativas», los tres puntos si llevan algo de Spotify, los diálogos de exportar, actualizar, «Más acciones», «Mover a otra fase», vetar, corregir y «ver todo» del análisis, y las listas de votos, vetos y correcciones de Cuenta.

## Patrones

- **Crear a Sesión:** View Transitions. Cada fase viaja de la tira a su tarjeta (`ph-*`), y también título, panel y botón. Sin soporte o sin movimiento, cambio directo.
- **Reparto:** abrir una fase cambia tamaños con 520ms; nada se reordena.
- **Datos derivados:** nunca cambian con algo a medias (arrastre); una sola actualización al confirmar.
- **Gestos:** ficha y pestañas siguen el dedo. El eje se decide a los 8px (lo vertical es del navegador), se ignoran los 24px de cada borde, se cambia con 20% del ancho o un golpe rápido, y en los extremos cede hasta 48px y vuelve.
- **Scroll (móvil):** solo la gráfica cambia de tamaño; header y nombre comparten una sola lámina. El foco nunca queda bajo lo fijo (`scroll-margin-top` de 164px y corrección tras animar). Alto de pantalla congelado por ancho.
- **Escape:** sube un nivel (canción, fase) y devuelve el foco a lo pulsado.
- **Deshacer antes que confirmar**, salvo lo que no se puede deshacer.

## Voz

Tuteo, frases cortas, mayúscula solo inicial. La misma acción conserva su nombre. Errores: qué pasó, qué se conserva y qué hacer, sin disculpas. El acceso web no se llama sesión.

**Términos** (referencia: glosario del proyecto, `Proyectos/setcraft/Glosario.md` en el vault; las mismas palabras en interfaz, conversaciones y código):

| Término | Qué es | No usar |
| --- | --- | --- |
| Sesión | Lista ordenada de canciones repartida en fases | set, mix, playlist |
| Fase, perfil, candidata, transición, salto forzado | ver glosario | bloque, momento, plantilla |
| Popularidad | baja, media o alta | mezcla |
| Fijar, Fijada | No cambia al regenerar; sí se puede quitar, mover, vetar o sustituir | bloquear, anclar, guardar |
| Imprescindible | Canción que eliges: entra obligatoriamente y conserva su sitio al regenerar | semilla, favorita, fija |
| Quitar | Sacar de esta sesión | eliminar, borrar |
| Vetar | Sacar y no volver a proponer hasta quitar el veto | bloquear |
| Borrar | Eliminar para siempre: una sesión o tus datos | quitar |
| Regenerar | Volver a buscar lo no fijado y rellenar huecos | |
| Hueco | Sitio sin canción | para las partes rellenables de la frase |
| Lista | La lista privada de Spotify de una sesión; también «lista» de artistas y de invitaciones | playlist |

- Atribución: «Títulos y artistas de Spotify, a través de ReccoBeats.» .
- Exportar nombra siempre a Spotify (ver «Exportar a Spotify»).
- Nombres de fase cortos: claves nuevas `phases.short.*` en los dos idiomas. En inglés: Warm-up, Build-up, Familiar, Peak, Closing (abreviar sin probar).

## Implementación

### CSP
`style-src 'self'`, `img-src 'self' data:`. Sin atributos `style` en HTML servido, sin `<style>` ni scripts en línea, sin recursos externos. Permitido: clases, atributos SVG, `:style` de Vue (CSSOM) y `element.animate`. Una variable CSS por elemento va con `:style`.

### Tailwind (tema)
- `apps/web/src/style.css` tiene las variables y las expone con `@theme inline`: colores (`bg-surface`, `text-muted`, `border-hair`, `bg-phase-peak`), `text-11` a `text-44`, `rounded-row|card|sheet`, `shadow-card|float`, `ease-spring` y `xs:` (26rem). `md:` y `lg:` de Tailwind ya son 48 y 64rem.
- Variantes `dark:` y `opaque:` sobre los atributos de `<html>`.
- `apps/web/public/theme.js`, archivo externo cargado en `<head>`, pone `data-theme` y `data-glass` antes de pintar, con la elección guardada en el navegador (`window.appearance`) o siguiendo al sistema y sus cambios.
- `@utility glass-card` (tarjeta de cristal de un solo nivel: dentro, solo rellenos planos), `glass-strip` y los botones. Por crear con los componentes: `glass-inner` y `phase-edge`.
- `guia/componentes.css` es referencia, no para copiar.

### Vue
| Pieza | Nombre |
| --- | --- |
| Header y apariencia | `AppHeader`, `AppMenu`, `AppearanceCard` (en Cuenta), `useAppearance` |
| Base | `AppDialog`, `AppToast` (estado en `stores/toasts`), `AppNotice`, `SetLine`, `SwitchControl`, `SegmentedControl`, `ProgressButton`, `SkeletonBlock` |
| Crear | `SetSentence`, `ValueDial`, `ProfileChoice`, `ArtistPanel` (rehacer), `PhaseTape` |
| Sesión | `SessionGraph` (sustituye a `SetCurve`), `PhaseCard`, `TrackRow`, `TrackDetail`, `TrackDeck`, `SummaryTabs` y sus cinco contenidos |
| Comportamiento | `useSwipe`, `usePhaseLayout`, `useShrinkOnScroll`, `useViewTransition` |

`PhaseStrip` se conserva para listas; `PhaseLegend` y `TransitionRow` dejan de usarse.

### Idiomas
Sin anchos fijos; probar inglés en frase, pestañas, tarjetas de fase cerrada y header. Plurales por `vue-i18n`; porcentajes y fechas con `Intl`.

Al cambiar tokens de color, comprobar en cada tema también lo que el navegador pinta por defecto (`::placeholder`, controles nativos, selección).

## Lista de comprobación de una pantalla

1. ¿Solo tokens? Ningún color, tamaño, espacio, radio, sombra, duración ni z-index suelto.
2. ¿Tres pesos y la escala de letra?
3. 375x667, 390x844, 1280x800 y 1440x900: sin scroll horizontal; en escritorio sin scroll de página.
4. Claro y oscuro, con y sin transparencias. Sin ellas, ningún `backdrop-filter` ni desenfoque.
5. Un solo nivel de cristal; texto sobre el fondo en `--ink`.
6. Targets de 44px; contraste AA (4,5 texto, 3 bordes y gráfica).
7. Teclado completo, foco visible y nunca tapado; Escape vuelve un nivel.
8. Estados: carga, vacío, error, éxito, deshabilitado.
9. Color acompañado de texto o forma.
10. Gestos con alternativa de botón o teclado.
11. `prefers-reduced-motion`.
12. es y en; textos de la tabla de términos.
13. CSP: consola sin avisos.
14. Contenido de Spotify con atribución y enlace.
