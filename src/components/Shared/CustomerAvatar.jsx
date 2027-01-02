import React, { useEffect, useState } from "react";
import { FiUser, FiX } from "react-icons/fi";
import { collection, doc, getDoc, getDocs, limit, query, where } from "firebase/firestore";
import { db } from "../../firebase";

const uidCache = new Map();
const phoneCache = new Map();
const inflightUid = new Map();
const inflightPhone = new Map();

function isValidHttpUrl(v) {
  if (typeof v !== "string") return false;
  return /^https?:\/\//i.test(v.trim());
}

export function extractCustomerPhotoUrl(data) {
  if (!data || typeof data !== "object") return "";
  if (data.profilePhotoRemoved === true) return "";
  if (Object.prototype.hasOwnProperty.call(data, "profilePhotoUrl")) {
    const raw = String(data.profilePhotoUrl || "").trim();
    return isValidHttpUrl(raw) ? raw : "";
  }
  const keys = ["profilePhotoUrl", "photoURL", "photoUrl", "profileImage", "profilePicture", "avatarUrl"];
  for (const k of keys) {
    const raw = String(data[k] || "").trim();
    if (isValidHttpUrl(raw)) return raw;
  }
  return "";
}

function last10Digits(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

async function resolveCustomerPhotoUrl({ userId, phone, photoUrl }) {
  if (isValidHttpUrl(photoUrl)) return String(photoUrl).trim();
  const uid = String(userId || "").trim();
  const rawPhone = String(phone || "").trim();
  const key10 = last10Digits(rawPhone);

  if (uid && uidCache.has(uid)) return uidCache.get(uid) || "";
  if (!uid && key10.length === 10 && phoneCache.has(key10)) return phoneCache.get(key10) || "";

  let found = "";
  if (uid) {
    if (inflightUid.has(uid)) return inflightUid.get(uid);
    const p = (async () => {
      try {
        const snap = await getDoc(doc(db, "users", uid));
        if (snap.exists()) {
          found = extractCustomerPhotoUrl(snap.data());
        } else {
          const qSnap = await getDocs(query(collection(db, "users"), where("uid", "==", uid), limit(1)));
          if (!qSnap.empty) found = extractCustomerPhotoUrl(qSnap.docs[0].data());
        }
      } catch {
        found = "";
      }
      uidCache.set(uid, found);
      if (key10.length === 10 && found) phoneCache.set(key10, found);
      inflightUid.delete(uid);
      return found;
    })();
    inflightUid.set(uid, p);
    const res = await p;
    if (res || key10.length !== 10) return res;
    found = res;
  }

  if (key10.length === 10) {
    if (phoneCache.has(key10)) return phoneCache.get(key10) || "";
    if (inflightPhone.has(key10)) return inflightPhone.get(key10);
    const candidates = [...new Set([rawPhone, `+91${key10}`, key10].filter(Boolean))];
    const p = (async () => {
      try {
        const pSnap = await getDocs(query(collection(db, "users"), where("mobile", "in", candidates), limit(1)));
        if (!pSnap.empty) found = extractCustomerPhotoUrl(pSnap.docs[0].data());
      } catch {
        found = "";
      }
      phoneCache.set(key10, found);
      inflightPhone.delete(key10);
      return found;
    })();
    inflightPhone.set(key10, p);
    return p;
  }
  return found;
}

export default function CustomerAvatar({ userId = "", phone = "", name = "", photoUrl = "", size = 40, disableLookup = false }) {
  const [url, setUrl] = useState(() => {
    if (isValidHttpUrl(photoUrl)) return String(photoUrl).trim();
    const uid = String(userId || "").trim();
    if (uid && uidCache.has(uid)) return uidCache.get(uid) || "";
    const key10 = last10Digits(phone);
    if (key10.length === 10 && phoneCache.has(key10)) return phoneCache.get(key10) || "";
    return "";
  });
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (isValidHttpUrl(photoUrl)) {
      setUrl(String(photoUrl).trim());
      return undefined;
    }
    const uid = String(userId || "").trim();
    const key10 = last10Digits(phone);
    if (uid && uidCache.has(uid)) {
      setUrl(uidCache.get(uid) || "");
      return undefined;
    }
    if (!uid && key10.length === 10 && phoneCache.has(key10)) {
      setUrl(phoneCache.get(key10) || "");
      return undefined;
    }
    if (!uid && key10.length !== 10) {
      setUrl("");
      return undefined;
    }
    if (disableLookup) {
      setUrl("");
      return undefined;
    }
    setUrl("");
    resolveCustomerPhotoUrl({ userId: uid, phone, photoUrl }).then((res) => {
      if (alive) {
        setUrl(res || "");
        setFailed(false);
      }
    });
    return () => { alive = false; };
  }, [userId, phone, photoUrl, disableLookup]);

  const showImage = Boolean(url && !failed);
  const styleDim = { width: size, height: size };

  if (!showImage) {
    return (
      <span
        style={styleDim}
        className="inline-flex shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-blue-900"
        aria-label={name ? `${name} avatar` : "Customer avatar"}
      >
        <FiUser size={Math.round(size * 0.48)} />
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setPreviewOpen(true);
        }}
        title={name ? `View ${name}'s photo` : "View customer photo"}
        style={styleDim}
        className="inline-flex shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-blue-200 bg-blue-50 p-0"
      >
        <img
          src={url}
          alt={name || "Customer"}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      </button>
      {previewOpen && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setPreviewOpen(false);
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/70 p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[360px] rounded-2xl bg-white p-3 text-center shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              aria-label="Close preview"
              className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-900 hover:bg-slate-50"
            >
              <FiX size={16} />
            </button>
            <img
              src={url}
              alt={name || "Customer"}
              loading="lazy"
              decoding="async"
              className="max-h-[320px] w-full rounded-xl object-cover"
            />
            {name && <div className="mt-2.5 text-sm font-bold text-slate-900">{name}</div>}
          </div>
        </div>
      )}
    </>
  );
}
