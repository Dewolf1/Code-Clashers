"""Account cosmetics. Claimed XP mints gold without spending level progress."""
from fastapi import APIRouter, Depends, HTTPException

from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic

router = APIRouter()
START_GOLD = 300
CATALOG = {
    "avatar": [
        ("fox", "Ember Fox", 0), ("owl", "Glacier Owl", 120),
        ("wolf", "Moonfang", 200), ("lion", "Sun King", 450),
        ("raven", "Void Raven", 280), ("dragon", "Jade Wyrm", 600),
    ],
    "frame": [
        ("iron", "Forged Iron", 0), ("frost", "Frostguard", 100),
        ("arcane", "Astral Crown", 240), ("solar", "Solar Dynasty", 500),
    ],
    "title": [
        ("scout", "Scout", 0), ("breaker", "Siegebreaker", 60),
        ("oracle", "The Oracle", 160), ("architect", "Grand Architect", 360),
    ],
    "badge": [
        ("vanguard", "Vanguard", 0), ("bolt", "Lightning Strike", 80),
        ("inferno", "Wildfire", 180), ("laurel", "Royal Crest", 400),
    ],
}
ITEMS = {key: dict(id=key, name=name, slot=slot, price=price)
         for slot, rows in CATALOG.items() for key, name, price in rows}
DEFAULTS = {slot: rows[0][0] for slot, rows in CATALOG.items()}


# Keep retired season items here so they remain usable after the pass closes.
EXCLUSIVES = {
    key: dict(id=key, name=name, slot=slot, season="frostfall")
    for key, name, slot in [
        ("snow", "First Snow", "badge"), ("lynx", "Aurora Lynx", "avatar"),
        ("warden", "Ice Warden", "title"), ("halo", "Polar Halo", "frame"),
        ("shard", "Shard Ring", "frame"), ("starfall", "Starfall", "badge"),
        ("bear", "Tundra Bear", "avatar"), ("sovereign", "Winter Sovereign", "title"),
    ]
}
ITEMS.update(EXCLUSIVES)


def balance(state):
    return START_GOLD + state.get("duel_gold", 0) + state.get("cup_gold", 0) + state.get("xp", 0) - state.get("gold_spent", 0)


def equipped(state):
    return {slot: ITEMS[key] for slot, key in {**DEFAULTS, **state.get("equipped", {})}.items()}


def inventory(uid, action=None, item_id=None):
    db = get_db()
    ref = db.collection("progression").document(uid)

    def update(read, save):
        state = read(ref).to_dict() or {}
        owned = set(DEFAULTS.values()) | set(state.get("owned", []))
        spent = state.get("gold_spent", 0)
        gold = balance(state)
        if action:
            item = ITEMS.get(item_id)
            if not item:
                raise HTTPException(404, "Item not found.")
            if action == "unlock" and item_id not in owned:
                if item_id in EXCLUSIVES:
                    raise HTTPException(403, "Only available through the season pass.")
                if item["price"] > gold:
                    raise HTTPException(409, "Not enough gold. Claim quest rewards to earn more.")
                gold -= item["price"]
                owned.add(item_id)
                save(ref, {"owned": sorted(owned), "gold_spent": spent + item["price"]})
            if action == "equip":
                if item_id not in owned:
                    raise HTTPException(403, "Unlock this item first.")
                state["equipped"] = {**state.get("equipped", {}), item["slot"]: item_id}
                save(ref, {"equipped": state["equipped"]})
        return dict(gold=gold, starter_gold=START_GOLD, items=[item for key, item in ITEMS.items()
                    if key not in EXCLUSIVES or key in owned],
                    owned=sorted(owned), equipped=equipped(state))

    return run_atomic(db, update) if action else update(lambda doc: doc.get(), None)


@router.get("")
async def get_shop(user: dict = Depends(get_current_user)):
    return inventory(user["uid"])


@router.post("/{item_id}/unlock")
async def unlock(item_id: str, user: dict = Depends(get_current_user)):
    return inventory(user["uid"], "unlock", item_id)


@router.post("/{item_id}/equip")
async def equip(item_id: str, user: dict = Depends(get_current_user)):
    return inventory(user["uid"], "equip", item_id)
