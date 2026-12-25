# Yard machines (Game mode)

From the feature audit (docs/agents/reports/2026-11-29-feature-audit.md, recommendation 1), approved by the user.

## Today

Big cranes (tier 3) and Loading kits (tier 1) bring ten cargo machines. In Sandbox each is an economy depot of its own,
an endless loader or an unloader (`KitDef.depot`). In Game mode `syncIndustries(w, true)` drops those roles, so the
machines are looks only, although their cards promise loading.

## The rule

In Game mode, a cargo machine **joined to a yard** speeds that yard's crane, loading and unloading, for the goods it
suits.

- **Joined to a yard**: the machine is spliced into the plain track running out of a depot's track (its own piece, or
  one of its further tracks, `Economy.setTracks`), at most `YARD_MACHINE_REACH` (2) pieces from the end of that track,
  with no points between. Right next to the yard is one piece away.
- **A yard** is an industry's, a warehouse's or a station's: any depot with a crane, but not a halt (no goods), a
  ferry slip (nothing craned), an airport, a mooring mast or a school.
- A move of the crane takes `craneTicks / factor` (rounded, at least a tick) for a good the machine suits, and its run
  along the train to that wagon is `factor` times as quick: the whole of the crane's work on that good. Research's
  quicker cranes, grab cranes and Lift and load still apply; the machine multiplies on top.
- **The best machine counts**, per good: two at one yard don't stack.
- It adds throughput, not coins: nothing is made, no heap is endless, prices are unchanged. Production still limits
  income.
- Sandbox is unchanged: there the machines stay endless loaders and unloaders, and nothing is sped.

## The table

| Machine | From | Speed | Goods |
| --- | --- | --- | --- |
| Conveyor | Big cranes | 2× | crates and boxed goods (below) |
| Gantry crane | Big cranes | 2× | heavy goods: stone, iron, planks, bricks, cars |
| Magnet crane | Big cranes | 2× | iron and ore |
| Harbour crane | Big cranes | 2× | every good, only at a harbour or a river landing |
| Wagon tipper | Big cranes | 2× | coal and ore |
| Coal chute | Big cranes | 2× | coal and ore |
| Log loader | Loading kits | 1.5× | logs |
| Grain elevator | Loading kits | 1.5× | grain |
| Drop hopper | Loading kits | 1.5× | grain, coal, stone and ore (what hoppers carry) |
| Goods shed | Loading kits | 1.5× | crates and boxed goods |

Crates and boxed goods: what rides in a goods van or a cold van (flour, furniture, tools, bread, juice, cheese, fish,
sugar, jam, cocoa, chocolate, paint, toys, glass, ice cream), and fruit and flowers in crates.

## Where it's worked out

`src/economy/yard-machines.ts` holds the table and the walk. `Economy.yardBoost(depotId)` gives a depot's factor per
good, worked out for the whole map once per layout revision and tracks version (a walk of a few pieces from each yard),
never per frame or per tick. The crane reads it once per move, as the move starts.

## What the player sees

- **The machine's card** (a placed piece tapped, Game mode; `src/game/yard-machine-words.ts`): the yard and goods it
  speeds, "Coal and ore 2× as fast at Mine" (and "and 1 more" when it's joined to two yards); or why it speeds
  nothing: "Not joined to a yard: lay it next to one for coal and ore 2×", "Nothing at Sawmill it suits: it speeds coal
  and ore", or for the harbour crane, "Join it to a harbour's or landing's track: 2×" and "Speeds only a harbour's or
  landing's crane".
- **The depot card**: a line under its goods for each machine speeding it, best first: "🏗 Coal chute: coal and ore 2×
  as fast". Drawn only when the card opens or the layout changes.
- **The research cards**: Big cranes "Giant cranes and chutes: join one to a yard's track and its crane loads its goods
  twice as fast."; Loading kits "Yard machines: join one to a yard's track and its crane loads its goods 1.5× as fast."
- The machine moves (`moves: "stopped"`, `Economy.standingAt`) while its yard's crane works a good it suits. In
  Sandbox it's a depot of its own and moves while a train stands at it, as before. (In Game mode it had no depot, so
  it never moved: now it does, when it's doing its job.) It's drawn by `KitView` as every kit's moving parts are.

## Saved state

None: the speed-up comes from the layout, which is saved already.
