"""Authentication & Session Router."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from app.models.schemas import UserCreate, UserProfile
from app.services.elo import build_default_user_profile, ensure_user_profile
from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db

router = APIRouter()


@router.post("/register", response_model=UserProfile)
async def register_user(
    payload: UserCreate,
    current_user: dict = Depends(get_current_user),
):
    """Register or sync a user profile in Firestore after Firebase Auth."""
    db = get_db()
    uid = current_user["uid"]

    # Security: ensure user only creates their own profile
    if payload.uid != uid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot register profile for another user ID",
        )

    user_ref = db.collection("users").document(uid)
    doc = user_ref.get()

    if doc.exists:
        data = doc.to_dict()
        return UserProfile(**data)

    new_profile = build_default_user_profile(
        uid=uid,
        username=payload.username,
        email=payload.email,
        avatar_url=payload.avatar_url,
    )
    user_ref.set(new_profile)
    return UserProfile(**new_profile)


@router.get("/me", response_model=UserProfile)
async def get_my_profile(current_user: dict = Depends(get_current_user)):
    """Get the authenticated user's profile."""
    db = get_db()
    uid = current_user["uid"]
    _, profile_data = ensure_user_profile(db, uid, current_user)
    return UserProfile(**profile_data)

