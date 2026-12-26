# Diseño

Maqueta de todas las pantallas del MVP, aprobada el 2026-12-24. La copia está en el vault (`Proyectos/setcraft/Diseño/mvp/`); `docs/design/` queda fuera de git.

## Dirección

Cabina oscura, pensada primero para el móvil. Lo que se recuerda es la sesión dibujada por fases: la misma tira de color en el acceso, al crear, en la lista y en la curva. El resto es sobrio.

## Color

| Token (`--color-*`) | Valor | Uso |
| --- | --- | --- |
| `booth` | `#0b0b10` | Fondo y campos |
| `deck` | `#16161f` | Paneles y diálogos |
| `raise` | `#1f1f2b` | Hover, esqueletos |
| `edge` | `#2a2a38` | Separadores decorativos |
| `line` | `#6e6e88` | Borde de controles (3:1) |
| `ink` | `#f2f2f7` | Texto, línea de BPM |
| `muted` | `#a0a0b2` | Texto secundario |
| `neon` | `#22d3ee` | Acción principal, foco, selección, fijado |
| `up` | `#34d399` | Correcto |
| `down` | `#fb7185` | Error, acción destructiva, salto de más del 6 % |
| `warn` | `#fbbf24` | Aviso, pendiente, sin datos |
| `warm` | `#7c83ff` | Fase Calentamiento |
| `rise` | `#b57bff` | Fase Subida |
| `known` | `#ec72c0` | Fase Reconocibles |
| `peak` | `#ff9152` | Fase Pico |
| `close` | `#5fbfb2` | Fase Cierre |

El color nunca va solo: fase con nombre, transición con aviso, «!» y texto, estado con forma y texto.

## Tipografía

Pila del sistema (`system-ui`), sin fuentes externas. Escala: 12, 14, 16 (base), 20, 28 px. BPM en 20 px, peso 750 y `tabular-nums`. Sin versalitas ni monoespaciada.

## Espaciado y forma

Múltiplos de 4 px; 16 px de margen en móvil. Radios: 2 px en tiras, 8 px en controles, 12 px en paneles. Sin sombras. Ancho máximo 72rem (28rem con márgenes en acceso, cuenta e invitaciones). Dos columnas desde 64rem.

## Componentes

- Botón: principal, contorno, discreto, peligro y peligro relleno; icono de 44 px. Estados: foco (3 px `neon`), pulsado, deshabilitado.
- Aviso: error, atención y correcto; título, explicación y siguiente paso.
- Tira de fases: segmentos proporcionales a los minutos.
- Curva: barras de energía con color de fase y línea de BPM; discontinua si faltan datos o hay hueco. SVG con atributos.
- Canción: título, artista, BPM, Camelot, marcas (Fijada, Semilla, Corregido por ti) y acciones. En móvil, mover (asa para arrastrar), fijar y «más»; en escritorio, además alternativas y quitar.
- Transición: fila entre canciones con escala de pitch (±6 %); destacada solo si hay aviso.
- Hueco: recuadro discontinuo con motivo y salidas.
- Diálogo: hoja inferior en móvil, centrado desde 48rem.
- Mover: arrastre; con teclado, Intro, flechas, Intro o Escape, anunciado en `aria-live`; siempre hay «Subir» y «Bajar» en el menú.
- Carga: esqueletos en listas; `progress` en generar y exportar.

Sin carátulas. Donde haya contenido de Spotify: atribución con logotipo alojado en la app y enlace «Abrir en Spotify» por canción.

## Movimiento

Solo al responder a una acción: entrada del diálogo (200 ms) y pulso de carga. Nada con `prefers-reduced-motion`.

## Voz

Tuteo, frases cortas, mayúscula solo inicial. Términos: sesión, fase, perfil, semilla, candidata, transición; «lista» solo para Spotify. El acceso web no se llama sesión: «Salir en este dispositivo», «Tu acceso ha caducado». La misma acción conserva su nombre. Textos en `es.json` y `en.json`; sin anchos fijos para que quepa cualquiera de los dos.

## Implementación

La CSP (`style-src 'self'`, `img-src 'self' data:`) impide atributos `style` en el HTML servido y recursos externos. Usar clases de Tailwind, atributos SVG y `:style` de Vue.
