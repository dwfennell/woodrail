// The EFF short word list 1 (https://www.eff.org/dice, CC BY 3.0), cut to 1024 words fit to give a child: sync codes
// are three of these and four digits (about 43 bits; see sync-code.ts).
// not shown: a code's words, typed on another device: the same in every language
export const WORDS: readonly string[] = `
acorn acre acts afar agent agile ahead aim ajar alarm alien alike alive aloe aloft aloha alone ample amuse angel
anger angle ankle apple april apron aqua area arena argue arise armor aroma array art ashen ashes atlas atom attic
audio avoid awake award awoke axis bacon badge bagel baggy baked baker balmy banjo barge barn basil bask batch bath
baton bats blade blank blast blaze blend bless blimp blink blob blot blunt blush boast boat body boil bok bolt boned
boney bonus bony book booth boots boss both boxer breed brick bride brim bring brink brisk broad broil broke brook
broom brush buck bud buggy bulk bunch bunny bunt bush busy buzz cable cadet cage cake calm cameo canal candy cane
cape card cargo carol carry carve case cash cause cedar chain chair chant charm chase cheek cheer chef chess chest
chew chief chili chill chip chomp chop chow chuck chunk churn chute cider cinch city civic civil clamp clap clash
clasp class claw clay clean clear cleat click cling clink clip cloak clock cloth cloud clump coach coast coat cod
coil cold colt come comic comma cone copy coral cork cot couch cough cover cozy craft crane crank crate crave crawl
crazy creme crepe crept crib cried crisp crop cross crowd crown crumb crush crust cub cure curl curry curve curvy cut
cycle dad daily dairy daisy dance dandy dart dash date dawn deal decal decay deck decor decoy deed delay denim dense
dent derby desk dial diary dice dig dill dime diner disco dish ditch dizzy dock dodge doll dome donut dot dove down
doze drama drank draw dress dried drift drill drive drone drove drum dry duck duct dug duke duo dusk dust duty eagle
early earth easel east eaten eats ebony echo edge eel eject elbow elder elf elk elm elves empty emu enter entry equal
erase erupt even exit fable fade fall false fancy fang fax feast feed fence ferry fetch fever fiber fifty film final
finch fit five flag flaky flame flap flask fled flick fling flint flip float flock flop floss flyer foam foe fog foil
folk food fool found fox foyer frame fresh fried frill front frost froth frown froze fruit gala game gap gas gave
gear gecko gem gift gig gills glad glass glide gloss glove glow glue goal golf gong good gooey goofy gown grab grain
grant grape graph grasp grass gravy gray green greet grew grid grill grip grit groom growl grub grunt guide gulp
gummy guy half halo halt happy hash hatch haven hazel hazy heap heat hedge help herbs hub hug hula human hunt hurry
hush hut ice icing icon icy igloo image ion iron item ivory ivy jab jam jaws jazz jeep jelly jet jiffy job jog jolly
jolt jot joy judge juice juicy july jumbo jump keep keg kept kick kilt king kite kitty kiwi knee knelt koala ladle
lady lake lance land large lasso last latch late lazy left lemon lens level lever lid life lift lilac lily limb limes
line lint lion lip list lived liver lunar lunch lung lyric maker mango manor many map march marry match math mocha
moist mold mom moody mop morse most motor motto mount mouse mousy mouth move movie mower mud mug mulch mule mull
mummy mural muse music musky mute nacho nail name nanny nap navy near neat neon nest net next niece ninth nutty oak
oasis oat ocean oil old olive onion only ooze opal open opera opt otter ouch ounce outer oval oven owl ozone pace
palm panda panic pants paper park party pasta patch path patio pecan penny pep perch perky pest petal petty photo
plank plant plaza plead plot plow pluck plug plus poach pod poem poet pogo point poise polar polka polo pond pony
poppy pork pouch pound pout power prank press print prism prize probe prong proof props prune pry pug pull pulp pulse
puma punch pupil puppy purr purse push putt quack quake quiet quill quilt quit quote race rack radar radio raft rail
rake rally ramp ranch range raven reach react rebel relax relay relic reply reset rhyme rice rich ride rinse ripen
rise risk ritzy river roast robe robin rock romp rope rover royal ruby rug rule runny rush rust rut sage salad salon
salsa salt same sandy satin saved savor sax say scale scan scare scarf scary scoff scoop scoot scope score scout
scrap scrub scuba scuff sedan send sepia serve set seven shack shade shady shaft shaky shape share sharp shed sheep
sheet shelf shell shine shiny ship shirt shock shop shore shout shown showy shred shrug shush shut shy sift silk
silly silo sip siren sixth size skate skew skid skier skies skip skirt skit sky slab slack slam slate slaw sled sleek
sleep sleet slept slice slick sling slip slit slot slug slurp slush small smash smell smile smog snack snap snarl
sneak sniff snore snout snowy snuff speak speed spend spent spied spill spiny spoil spoke spoof spool spoon sport
spot spout spray spree spur squad squat squid stack staff stage stain stamp stand stark start state steam steep stem
step stew stick sting stir stock stole stomp stony stood stool stop storm stout stove straw stray stuck stud stuff
stump stung stunt suds sugar sulk surf sushi swab swan swarm sway sweep swell swept swim swing swipe swirl swoop
syrup tacky taco tag take tall talon tamer tank taps tart task taste tasty thank thaw theme thing think thorn thud
thumb thump tiara tidal tidy tiger tile tilt tint tiny trace track trade train trap trash tray treat tree trek tribe
trick trio trout truck trunk try tug tulip tummy turf tusk tutor tutu tux tweak tweet twice twine twins twirl twist
uncle unit upon upper value verse vest video view visor vocal voice volt vowel wad wafer wages wagon wake walk wand
wasp watch water wavy wheat whiff whole whoop wick widen width wilt wind wing wink wipe wise wish wispy wok wolf wool
word work worry woven wrist yam yard year yeast yelp yodel yoga yummy zebra zero zesty zippy zone zoom`
  .trim()
  .split(/\s+/);
