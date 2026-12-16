import { useCallback, useState } from 'react';
import type { Profile } from '../types';
import { getStoredToken, loginModerator, storeToken } from '../lib/api';

const PROFILE_KEY = 'osmo.profile';

function loadProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Profile>;
    if (p && typeof p.name === 'string' && p.name.trim()) {
      return { name: p.name, department: typeof p.department === 'string' ? p.department : '' };
    }
  } catch {
    /* ignora */
  }
  return null;
}

export function useProfile() {
  const [profile, setProfileState] = useState<Profile | null>(loadProfile);
  const setProfile = useCallback((p: Profile | null) => {
    setProfileState(p);
    try {
      if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
      else localStorage.removeItem(PROFILE_KEY);
    } catch {
      /* ignora */
    }
  }, []);
  return { profile, setProfile };
}

export function useModerator() {
  const [token, setToken] = useState<string | null>(getStoredToken);
  const login = useCallback(async (pin: string) => {
    const t = await loginModerator(pin);
    storeToken(t);
    setToken(t);
  }, []);
  const logout = useCallback(() => {
    storeToken(null);
    setToken(null);
  }, []);
  return { token, isModerator: token !== null, login, logout };
}
