# Web e instaladores de FreeTV: notas para Claude

## Reglas

- FreeTV se instala **siempre** con su Tienda y con Stremio Claude (en Samsung, además, TizenBrew). Sin casillas para elegir.
- `connector/src/lg.js` y `android/core/.../Installer.java` hacen los mismos pasos: un cambio en uno va también en el otro.
- Un cambio de Android o Samsung no puede tocar LG, y al revés.
- Las descargas (release `descargas`) se rehacen solas cada hora si cambia FreeTV o sale una versión de Stremio Claude. Los **textos**
  de la web (`landing.js`, `i18n.js`, `README.md`, español e inglés) no: hay que ponerlos al día con cada versión.
- Nunca pedir, guardar ni repetir la passphrase ni ninguna clave.

## Fallos ya cometidos (no repetirlos)

Cada fallo nuevo se apunta aquí, en el mismo commit que lo arregla.

- **La Tienda se instalaba pero no podía instalar ninguna app**, tres veces y por tres motivos: su llave era una casilla sin marcar; la
  tele no se fiaba de los certificados de GitHub (`store-service/curl.sh`); y BusyBox 1.36 ya no acepta `timeout -t N` (`TMO` en
  `store.js`). Todas las pruebas pasaban, porque la tele simulada contesta que sí a todo. Ahora `connector/test/store.test.js` instala
  una app con la Tienda **del paquete que se va a publicar**, en un shell con el `timeout` y el `curl` de una tele antigua y de una
  nueva, y el instalador pregunta a la tele real (`STORE_CHECK`). Una orden nueva para la tele se prueba con las dos.
- **Dar por buena la primera causa**: se dijo que era la casilla, y con ella marcada seguía fallando. Pedir el mensaje exacto y el
  Diagnóstico antes de decir que está arreglado, y decir siempre si no se ha probado en una tele de verdad.
- **«FreeTV ?» en Diagnóstico**: el instalador no ponía `version` en `config.js` y FreeTV no sabía si había una más nueva.
- **Stremio Claude nuevo sin publicar**: la comprobación de cada hora solo miraba FreeTV (`apps-version.txt` lo arregla).
- **Una prueba que fallaba 1 de cada 256 veces**: un número de serie que empezaba por 0x00 (`int` en `der.js`). Si una prueba falla sin
  motivo aparente, buscar la causa y no relanzarla sin más.
- **Decir «publicado» antes de tiempo**: mirar que el trabajo `publish` acabó bien y que `freetv-version.txt` y `apps-version.txt` de la
  release `descargas` son los esperados.
