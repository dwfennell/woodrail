import { findCrossings, styleCrossings, type LevelCrossing } from "../landscape";
import type { Prop, PropPose } from "../props/store";
import type { PropSource } from "../render/props/props-view";
import type { Game } from "./game";

/** What the level crossings and the props as drawn need of the game. */
type CrossingPropsHost = Pick<Game, "landscape" | "layout" | "props" | "crossingsView" | "propsView" | "invalidate" | "propsChanged">;

/**
 * The level crossings found from the track and roads, styled by the crossing props on them, and the props as drawn:
 * all but those linked crossing props, and any shown for a moment somewhere other than where they stand
 * (`previewProp`). Owned by `Game`; nothing here runs per frame.
 */
export class CrossingProps {
  /** The level crossings as derived from the track and roads (`findCrossings`), before their styles. */
  private crossings: LevelCrossing[] = [];
  /** What the crossings' styles were last worked out from (the props' version, the prop in the hand). */
  private stylesFor = "";
  /** The crossing props drawn as their crossings' styles (not as props: see `style`). */
  private linkedProps: ReadonlySet<number> = new Set();
  private linkedVersion = 0;
  /** The props drawn by `propsView`: all but the linked crossing props. Its version: see `shown`. */
  private readonly drawnProps = {
    version: 0,
    get: (id: number): Prop | undefined => (this.linkedProps.has(id) ? undefined : this.previewed(this.game.props.get(id))),
    all: (): Iterable<Prop> => this.unlinkedProps(),
  };
  private drawnFor = "";

  /**
   * Props drawn somewhere other than where they stand, for a moment (a town's house about to swap places with the one
   * in the hand shows at its new lot: see `previewProp`). Only drawn so: the store, and so saves, keep where it stands.
   */
  private readonly previews = new Map<number, PropPose>();
  private previewVersion = 0;

  /** The crossings' road squares, and a version that goes up as they're found again (road vehicles' paths key on it). */
  readonly squares = { version: 0, squares: new Set<number>(), has(i: number): boolean { return this.squares.has(i); } };

  /** `hidden`: the prop in the hand (−1 for none), not drawn where it stood. */
  constructor(
    private readonly game: CrossingPropsHost,
    private readonly hidden: () => number,
  ) {}

  /** The level crossings on the map now, as found from track and roads. */
  get levelCrossings(): readonly LevelCrossing[] {
    return this.crossings;
  }

  private *unlinkedProps(): Iterable<Prop> {
    for (const p of this.game.props.all()) if (!this.linkedProps.has(p.id)) yield this.previewed(p)!;
  }

  private previewed(p: Prop | undefined): Prop | undefined {
    const at = p && this.previews.get(p.id);
    return at ? { ...p, ...at } : p;
  }

  /** Draw prop `id` at `pose` for now (null: where it stands again). */
  previewProp(id: number, pose: PropPose | null): void {
    if (pose) this.previews.set(id, pose);
    else if (!this.previews.delete(id)) return;
    this.previewVersion++;
    this.game.propsChanged();
  }

  /** The props to draw (see `drawnProps`), its version brought up to date with the store's, the links' and previews'. */
  shown(): PropSource {
    const key = `${this.game.props.version}|${this.linkedVersion}|${this.previewVersion}`;
    if (key !== this.drawnFor) {
      this.drawnFor = key;
      this.drawnProps.version++;
    }
    return this.drawnProps;
  }

  /** Track or roads changed (or a new world): the crossings are found again, and styled. */
  changed(): void {
    this.crossings = findCrossings(this.game.landscape, this.game.layout);
    const squares = new Set<number>();
    for (const c of this.crossings) for (const i of c.squares) squares.add(i);
    const old = this.squares.squares;
    if (squares.size !== old.size || [...squares].some((i) => !old.has(i))) {
      this.squares.squares = squares;
      this.squares.version++;
    }
    this.style(true);
  }

  /**
   * Each crossing's style, from the crossing props on it (`styleCrossings`): worked out again only when the props
   * changed (or `force`: the crossings did). A prop that becomes linked, or stops being, is drawn again (or not).
   */
  style(force = false): void {
    const hidden = this.hidden();
    const key = `${this.game.props.version}|${hidden}`;
    if (!force && key === this.stylesFor) return;
    this.stylesFor = key;
    const { crossings, linked } = styleCrossings(this.crossings, this.game.props.all(), hidden);
    this.game.crossingsView.setCrossings(crossings);
    this.game.invalidate();
    const same = linked.size === this.linkedProps.size && [...linked].every((id) => this.linkedProps.has(id));
    if (same) return;
    this.linkedProps = linked;
    this.linkedVersion++;
    // (In the constructor, before the props are drawn at all.)
    if (this.game.propsView) this.game.propsView.sync(this.shown(), hidden);
  }
}
