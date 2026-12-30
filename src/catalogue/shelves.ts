import { type Msg, msg } from "../i18n";

/**
 * Which catalogue models the tray offers as props, and where: tab → shelves → asset ids. An asset not listed here
 * isn't in the game yet — see the sandbox assets design's "Deferred" list: roads (waiting for the road system), tunnels
 * (waiting for track that tunnels through hills), the catalogue's own track and trains (they need mechanics), and the
 * sky (clouds, rainbow, sun and moon).
 */
export interface PropShelf {
  label: Msg;
  assets: readonly string[];
}

export interface PropTab {
  id: string;
  label: Msg;
  shelves: readonly PropShelf[];
}

export const PROP_TABS: readonly PropTab[] = [
  {
    id: "buildings",
    label: msg("Buildings"),
    shelves: [
      {
        label: msg("Railway"),
        assets: [
          "bldg-country-halt",
          "bldg-mountain-station",
          "bldg-observatory",
          "bldg-harbour-station",
          "bldg-signal-box",
          "bldg-ticket-booth",
          "bldg-waiting-shelter",
          "bldg-platform-furnished",
          "bldg-station-clock",
          "bldg-water-tower",
          "bldg-coal-stage",
          "bldg-goods-shed",
          // Kit pieces (src/track/kits.ts): they carry real track trains use.
          "bldg-two-platform-station",
          "bldg-grand-terminus",
          "bldg-engine-shed",
          "bldg-royal-shed",
          "bldg-roundhouse-segment",
          "bldg-castle-gate",
        ],
      },
      {
        label: msg("Houses & shops"),
        assets: [
          "bldg-townhouse",
          "bldg-thatched-cottage",
          "bldg-timber-house",
          "bldg-bungalow",
          "bldg-brick-house",
          "bldg-narrow-house",
          "bldg-corner-shop",
          "bldg-terrace",
          "bldg-semi-detached",
          "bldg-villa",
          "bldg-cottage-row", "bldg-apartment-block", "bldg-bakery", "bldg-cafe", "bldg-post-office", "bldg-toy-shop", "bldg-market-stall", "bldg-ice-cream-kiosk", "bldg-petrol-station"],
      },
      {
        label: msg("Town"),
        assets: ["bldg-town-hall", "bldg-library", "bldg-college", "bldg-market-hall", "bldg-church", "bldg-school", "bldg-hospital", "bldg-fire-station", "bldg-police-station", "bldg-lighthouse", "bldg-control-tower"],
      },
      {
        label: msg("Farm & industry"),
        assets: ["bldg-farmhouse", "bldg-red-barn", "bldg-silo", "bldg-windmill", "bldg-watermill", "bldg-dairy", "bldg-sawmill", "bldg-factory", "bldg-warehouse"],
      },
      // Grand projects (spec 2026-11-05): each at every build stage. In Game mode they're built from a City ★'s card.
      { label: msg("Grand projects"), assets: ([["grand-exhibition", 4], ["grand-cathedral", 4], ["grand-royal-train", 3], ["grand-flyer", 3], ["grand-central", 3], ["grand-ferris-wheel", 3], ["grand-museum", 3], ["grand-far-bridge", 4], ["grand-far-span", 4]] as const).flatMap(([p, n]) => Array.from({ length: n + 1 }, (_, i) => `${p}-${i}`)) },
    ],
  },
  {
    id: "nature",
    label: msg("Nature"),
    shelves: [
      {
        label: msg("Trees"),
        assets: [
          "scene-lollipop-tree",
          "scene-cone-fir",
          "scene-stacked-disc-tree",
          "scene-birch",
          "scene-apple-tree",
          "scene-willow",
          "scene-autumn-tree",
          "scene-palm",
          "scene-snowy-fir",
          "scene-christmas-tree",
          "scene-cactus",
        ],
      },
      { label: msg("Plants & flowers"), assets: ["scene-bush-trio", "scene-hedge", "scene-flower-bed", "scene-tulip-row", "scene-toadstool", "scene-pumpkin-patch"] },
      { label: msg("Rocks & water"), assets: ["scene-rocks", "scene-mountain", "scene-cliff", "scene-waterfall", "scene-lily-pond", "scene-river-bend", "scene-beach"] },
      { label: msg("Farm"), assets: ["scene-crop-rows", "scene-haystacks", "scene-scarecrow", "scene-beehives"] },
      { label: msg("Outdoors"), assets: ["scene-big-top", "scene-tent", "scene-campfire", "scene-picnic", "scene-snowman"] },
      // The secret sites (Game mode hides them on the map): each before it's found and after.
      { label: msg("Secrets"), assets: [...["secret-lost-mine", "secret-castle", "secret-lake", "secret-shipwreck", "secret-stones", "secret-footprint", "secret-summit"].flatMap((id) => [`${id}-hidden`, id]), "secret-stones-midsummer", "secret-summit-1", "secret-summit-2", "secret-summit-3", "secret-summit-4"] },
    ],
  },
  {
    id: "town",
    label: msg("Town"),
    shelves: [
      {
        label: msg("Street"),
        assets: [
          "scene-street-lamp",
          "scene-bench",
          "scene-bus-stop",
          "scene-post-box",
          "scene-phone-box",
          "scene-clock-post",
          "scene-signpost",
          "scene-traffic-lights",
          "scene-market-stall",
          "scene-bins-bollards",
          "scene-flagpole",
          "scene-bunting",
        ],
      },
      { label: msg("Park"), assets: ["scene-fountain", "scene-bandstand", "scene-playground", "scene-park-gate", "scene-statue"] },
      { label: msg("Fences & walls"), assets: ["scene-picket-fence", "scene-rail-fence", "scene-stone-wall", "scene-farm-gate", "scene-stile"] },
    ],
  },
  {
    id: "vehicles",
    label: msg("Vehicles"),
    shelves: [
      {
        label: msg("Road"),
        assets: [
          "veh-family-car",
          "veh-taxi",
          "veh-police-car",
          "veh-ambulance",
          "veh-delivery-van",
          "veh-post-van",
          "veh-ice-cream-van",
          "veh-camper-van",
          "veh-town-bus",
          "veh-double-decker",
          "veh-school-bus",
          "veh-trolleybus",
          "veh-motorbike",
          "veh-bicycle",
          "veh-horse-cart",
        ],
      },
      {
        label: msg("Work"),
        assets: [
          "veh-fire-engine",
          "veh-tow-truck",
          "veh-crane-truck",
          "veh-dump-truck",
          "veh-cement-mixer",
          "veh-petrol-tanker",
          "veh-log-truck",
          "veh-tractor-trailer",
          "veh-combine-harvester",
          "veh-forklift",
          "veh-digger",
          "veh-road-roller",
        ],
      },
      { label: msg("Boats"), assets: ["veh-rowing-boat", "veh-sailing-boat", "veh-fishing-boat", "veh-tugboat", "veh-paddle-steamer", "veh-car-ferry", "veh-cargo-ship", "veh-submarine"] },
      { label: msg("River and sea"), assets: ["water-river-tug", "water-barge", "water-barge-logs", "water-barge-stone", "water-barge-ore", "water-barge-coal", "water-barge-grain", "water-cargo-ship", "water-train-ferry", "water-landing", "water-ferry-slip", "water-boatyard", "water-shipyard", "water-tug-frame", "water-tug-planked", "water-ship-frame", "water-ship-planked"] },
      { label: msg("Air"), assets: ["veh-propeller-plane", "veh-seaplane", "veh-helicopter", "veh-hot-air-balloon", "veh-airship", "veh-rocket-pad", "veh-space-shuttle"] },
    ],
  },
  {
    id: "life",
    label: msg("People & animals"),
    shelves: [
      {
        label: msg("Railway people"),
        assets: ["life-driver", "life-conductor", "life-station-master", "life-guard", "life-porter", "life-signal-operator", "life-traveller", "life-tourist"],
      },
      {
        label: msg("Townsfolk"),
        assets: [
          "life-family",
          "life-child-balloon",
          "life-grandparent",
          "life-farmer",
          "life-fisher",
          "life-firefighter",
          "life-police",
          "life-postie",
          "life-baker",
          "life-chef",
          "life-doctor",
          "life-builder",
          "life-crane-operator",
          "life-ice-cream-seller",
          "life-band",
        ],
      },
      { label: msg("Farm animals"), assets: ["life-cow", "life-sheep", "life-pig", "life-horse", "life-goat", "life-chickens", "life-ducks", "life-geese", "life-dog", "life-cat"] },
      {
        label: msg("Wild animals"),
        assets: [
          "life-rabbit",
          "life-fox",
          "life-deer",
          "life-squirrel",
          "life-owl",
          "life-frog",
          "life-bear",
          "life-swans",
          "life-fish-jumping",
          "life-seagulls",
          "life-butterfly",
          "life-penguins",
          "life-elephant",
          "life-giraffe",
          "life-dinosaur",
        ],
      },
    ],
  },
  {
    id: "machines",
    label: msg("Machines"),
    shelves: [
      // The machines that carry their own track are kit pieces (src/track/kits.ts), real track trains use; those still
      // to be made into kits are held back (see RAIL_HELD_BACK).
      {
        label: msg("Railway & yard"),
        assets: [
          "mech-magnet-crane",
          "mech-lever-frame",
          "mech-whistle-post",
          "mech-telegraph-pole",
          "mech-wind-turbine",
          "mech-radio-mast",
          "mech-ticket-barrier",
          "mech-lighthouse-beacon",
          // A show piece: a 216 straight, a toy copy of an engine crossing it running the loop beside it.
          "mech-loop-the-loop",
          "mech-gantry-crane",
          "mech-harbour-crane",
          "mech-log-loader",
          "mech-grain-elevator",
          "mech-cargo-conveyor",
          "mech-coal-chute",
          "mech-tipping-dump",
          "mech-drop-hopper",
          "mech-water-crane",
          "mech-coaling-crane",
          "mech-fuel-station",
          "mech-weighbridge",
          "mech-train-wash",
          "mech-turntable",
          "mech-transfer-table",
          "mech-train-lift",
          "mech-lift-bridge",
          // The buffer stop (a kit piece: the buffer's track, the model drawn on it), and crossing styles (props dropped
          // on a level crossing: src/landscape/crossing-styles.ts). (The signal skins are a Signal's styles now, on its
          // card: signals spec §4, §9. Their pieces in old saves still load and work.)
          "mech-buffer-stop-lamp",
          "mech-level-crossing",
          "mech-gated-crossing",
        ],
      },
    ],
  },
];

/**
 * Decorative bridges: a shelf on the Track tab, after the track bridges. Empty for now: each model bridge carries its
 * own deck of track that trains can't use (see RAIL_HELD_BACK).
 */
export const BRIDGE_PROP_SHELVES: readonly PropShelf[] = [];

/**
 * The signal skins' models (kit pieces: a signal piece's track with the model on it). No longer offered on a shelf:
 * a Signal (a mark on a joint) has their looks as its styles (signals spec §4, §9). Old saves' pieces still load and work.
 */
export const SIGNAL_SKIN_ASSETS: readonly string[] = ["mech-semaphore-signal", "mech-colour-light-signal", "mech-signal-gantry"];

/**
 * Catalogue models that look as if they join the railway but don't yet: each carries its own stretch of track (or runs
 * on it) that trains can't use: signals and crossings on a length of track, cranes and loaders over a siding, the
 * railway kit (turntable, lift, wash, loop-the-loop), the model bridges, stations with their own tracks, the castle
 * gate the line runs through. Off the tray until they work with real track; the models stay in the catalogue (and the
 * viewer) to be reworked, and any already placed in a saved map still load.
 */
export const RAIL_HELD_BACK: readonly string[] = [
  // (The stations, sheds, castle gate, cargo machines, engine services, weighbridge, wash, turntable, transfer table, train lift,
  // signals and buffer stop are kit pieces now, on their shelves: src/track/kits.ts; the level and gated crossings
  // are crossing styles: src/landscape/crossing-styles.ts.)
  "mech-track-cleaner",
  "mech-stone-arch-bridge",
  "mech-viaduct",
  "mech-truss-bridge",
  "mech-suspension-bridge",
  "mech-covered-bridge",
  "mech-trestle",
  "mech-rope-bridge",
  "mech-bascule-bridge",
  "mech-swing-bridge",
  "mech-road-over-rail",
  "mech-river-ford",
];
