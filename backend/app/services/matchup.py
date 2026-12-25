"""Public banner data captured at deployment, before preparation orders exist."""


def matchup_banner(db, read, clan):
    members = clan.get("member_uids") or []
    names = []
    for uid in members[:3]:
        profile = read(db.collection("users").document(uid)).to_dict() or {}
        if profile.get("username"):
            names.append(profile["username"])
    return {"badge": clan.get("badge_url"), "elo": clan.get("clan_elo"),
            "streak": clan.get("war_win_streak"), "names": names, "count": len(members)}
