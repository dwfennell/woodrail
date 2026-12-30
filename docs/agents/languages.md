# Languages

How text gets into the game, and how it's translated. The design: `docs/superpowers/specs/2026-12-24-localization-design.md`.

- **New text**, anywhere in the game: `tr("Loading at {place}", { place })` (`src/i18n/index.ts`), whole sentences, never
  pieces joined; `trn` for a number; `msg` and `say` for a table. Then translate it, in the same change, in each language:
  `npm run i18n -- --todo de` lists what German lacks.
- **Checked by `npm test`** (`scripts/i18n/messages.test.mjs`): no new words written straight into the code (the old ones,
  waiting for their slice, are in `unmoved.json`: it only shrinks, `npm run i18n -- --moved`), and no sentence missing from
  a language, nor one left there for English that's gone. `-- --unmoved hud` lists a file's old ones.
- **Translate** in `src/i18n/lang/<code>.ts`. Look at where the sentence is said (`--todo` gives the file and line). Then read
  it again on its own another time: no one checks it before players do.
- **See it:** `?lang=de` in the link; `npm run e2e:languages` for its fit at 360 px: add a new card to its `cards`, a line's or route's screen to
  its `lines`. Words too
  long for a row wrap in every language but English: `html:not([lang="en"])` in `src/style.css`.
- **A player reports a mistake:** the report says the language. Fix the sentence, and look for the same mistake elsewhere.

- **A line's name** is kept in English where the game gave it ("Red line 2"): show it with `lineLabel`
  (`src/game/line-name.ts`), never `line.name`.

## Voice

Friendly and plain, as in English; the player is du, tu, tú. Short: a button's word has the English's room. Buttons are
infinitives in German and French; advice is an imperative. The names of towns, engines and Woodrail stay as they are.
A long German label needs places to break, `\u00ad` ("Spielzeug\u00adwerkstatt"), or it runs out of its tray tile.
Avoid a pronoun for a good or a place ("it", "them"): its gender changes with the word. Say "{goods}: …" instead.

## Words

`scripts/i18n/glossary.mjs` checks most of these. Change one there, here and in every sentence together.

| English | German | French | Spanish | Mind |
|---|---|---|---|---|
| switch, points | Weiche | aiguillage | desvío | one thing in the game, two words in English |
| passing loop | Ausweichgleis | voie d'évitement | apartadero | |
| siding | Nebengleis | voie de garage | vía lateral | |
| signal | Signal | signal | señal | |
| block | Block | canton | tramo | the track a signal guards |
| yard (an industry's track) | Ladegleis | voie de chargement | vía de carga | not "quai": that's the harbour's |
| wagon, car | Wagen | wagon | vagón | "Cars", the good, are Autos, autos, coches |
| engine | Lok | locomotive | locomotora | |
| breakdown crane | Kranzug | train-grue | tren grúa | |
| line | Linie | ligne | línea | |
| route | Route | itinéraire | ruta | |
| stop | Halt | arrêt | parada | |
| unpin (a switch) | lösen | libérer | soltar | |
| Re-rail | Aufgleisen | Remettre sur rails | Encarrilar | |
| dispatcher | Fahrdienstleiter | régulateur | control de tráfico | "regulador" is a throttle |
| harvester | Harvester | abatteuse | cosechadora forestal | |
| research | Forschung | recherche | investigación | |
| goal | Ziel | objectif | objetivo | |
| chain hints | Lieferketten-Hilfe | aide aux filières | ayuda de producción | |
| card (of a train, a place) | Infokarte | fiche | ficha | "Karte" alone is the map |
| map | Karte | carte | mapa | |
| map seed | Karten-Code | code de la carte | código del mapa | |
| signal box | Stellwerk | poste d'aiguillage | puesto de señales | |
| level crossing (road) / crossing (track) | Bahnübergang / Kreuzung | passage à niveau / croisement | paso a nivel / cruce | |
| halt | Haltepunkt | halte | apeadero | |
| coach | Personenwagen | voiture | coche | a "car" of a train is a Wagen, wagon, vagón |
| caboose | Begleitwagen | fourgon de queue | furgón de cola | |
| a spark (of power) | Funke | étincelle | chispa | |
| level (of track) | Ebene | niveau | nivel | |
| Auto (a signal, a piece) | Automatik | automatique | automático, automática | "Auto" is a car |
| on, off (a setting) | an, aus | activé, désactivé | activado, desactivado | agrees with its word |
| Cloud save | Cloud-Speicher | Sauvegarde en ligne | Guardado en la nube | |
| rack | Zahnradstrecke | crémaillère | cremallera | |
| good, goods | Gut, Güter | marchandise | mercancía | not "Waren" |
| overhaul, in the works | Überholung | révision | puesta a punto, taller | |
| City, City ★ / town / village / hamlet | Großstadt / Stadt / Dorf / Weiler | grande ville / ville / village / hameau | gran ciudad / ciudad / pueblo / aldea | a town's size |
| place (of a town) | Einrichtung | lieu | lugar | on a town's card |
| fair / funfair (a place) | Jahrmarkt / Vergnügungspark | fête foraine / parc d'attractions | feria / parque de atracciones | both can be on one card |
| grand project, stage | Großprojekt, Stufe | grand projet, étape | gran proyecto, etapa | |
| achievements, sticker, wonder | Erfolge, Sticker, Wunder | succès, autocollant, merveille | logros, pegatina, maravilla | |
| school / college / university | Schule / Hochschule / Universität | école / lycée / université | escuela / instituto / universidad | |
| queue (of researches) | Warteschlange | file | cola | |
| dock shed | Hafenschuppen | hangar de quai | almacén del muelle | |
| ferry slip / train ferry | Fähranleger / Eisenbahnfähre | débarcadère du bac / ferry ferroviaire | muelle del transbordador / ferri de trenes | |
| Draw, Clear (tools) | Zeichnen, Abräumen | Dessiner, Enlever | Dibujar, Quitar | |
| underpass, tunnel mouth | Unterführung, Tunneleinfahrt | passage inférieur, entrée de tunnel | paso inferior, boca de túnel | |
| the felt (the map's ground) | Filz | feutre | fieltro | |
| plot (of land for sale) | Grundstück | parcelle | parcela | |
| lot (for a house) | Bauplatz | parcelle à bâtir | solar | |
| Sandbox / Game | Sandkasten / Spiel | Bac à sable / Partie | Juego libre / Partida | the two modes |
| Show me | Zeigen | Montrer | Mostrar | quoted in tips |
| powered yard | Betrieb mit Strom | industrie alimentée | industria con electricidad | |
| ruin | Ruine | ruine | ruina | |
