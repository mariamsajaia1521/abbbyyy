import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from "firebase/firestore";
import { ageMonths } from "./dates";
import { routeDistance } from "./domain";
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from "./firebase";
import type {
  Booth,
  Memory,
  Mood,
  Pet,
  PetData,
  PetInput,
  Profile,
  RoutePoint,
  Vaccination,
  VetContact,
  Voucher,
  WalkSession,
} from "./types";

const mediaCache = new Map<string, string>();

function ownerId(): string {
  const user = auth.currentUser;
  if (!user) throw new Error("USER:ჯერ შედი შენს ანგარიშში.");
  if (!user.emailVerified)
    throw new Error("USER:ჯერ დაადასტურე შენი ელფოსტა.");
  return user.uid;
}

function toIso(value: unknown): string {
  if (typeof value === "string") return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as Timestamp).toDate === "function"
  ) {
    return (value as Timestamp).toDate().toISOString();
  }
  return new Date().toISOString();
}

async function compressPhoto(file: File): Promise<string> {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 8 * 1024 * 1024 ||
    file.size === 0
  )
    throw new Error("USER:აირჩიე JPG, PNG ან WebP ფოტო, მაქსიმუმ 8 მბ.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("USER:სურათი ვერ გაიხსნა. აირჩიე სხვა ფოტო.");
  }
  try {
    if (
      bitmap.width <= 0 ||
      bitmap.height <= 0 ||
      bitmap.width * bitmap.height > 64_000_000
    ) {
      throw new Error(
        "USER:ფოტოს ზომა მეტისმეტად დიდია. აირჩიე 64 მეგაპიქსელზე მცირე ფოტო.",
      );
    }
    const maxDim = 960;
    let scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("USER:სურათის დამუშავება ვერ მოხერხდა.");

    for (const quality of [0.82, 0.7, 0.55, 0.42]) {
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      const webp = canvas.toDataURL("image/webp", quality);
      const out = webp.startsWith("data:image/webp")
        ? webp
        : canvas.toDataURL("image/jpeg", quality);
      if (out.length <= 420_000) return out;
      scale *= 0.8;
    }
    throw new Error("USER:ფოტოს ზომა მეტისმეტად დიდია. სცადე სხვა ფოტო.");
  } finally {
    bitmap.close();
  }
}

function isTransientOffline(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === "object" && error && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
  return (
    code === "unavailable" || /the client is offline|unavailable/i.test(msg)
  );
}

async function withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isTransientOffline(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 600));
    return fn();
  }
}

export async function getPets(): Promise<Pet[]> {
  const owner = ownerId();
  const path = "pets";
  try {
    const snap = await withTransientRetry(() =>
      getDocs(
        query(collection(db, path), where("owner_id", "==", owner), limit(50)),
      ),
    );
    return snap.docs
      .map((item) => {
        const raw = item.data();
        return {
          id: item.id,
          owner_id: String(raw.owner_id),
          name: String(raw.name),
          species: raw.species as Pet["species"],
          gender: raw.gender as Pet["gender"],
          breed: String(raw.breed),
          birth_date: String(raw.birth_date),
          weight_kg: Number(raw.weight_kg),
          microchip: raw.microchip ? String(raw.microchip) : null,
          photo_path: String(raw.photo_path),
          created_at: toIso(raw.createdAt),
        };
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getProfile(): Promise<Profile | null> {
  const owner = ownerId();
  const path = `profiles/${owner}`;
  try {
    const snap = await withTransientRetry(() =>
      getDoc(doc(db, "profiles", owner)),
    );
    if (!snap.exists()) {
      return {
        id: owner,
        display_name: auth.currentUser?.displayName || "",
        created_at: new Date().toISOString(),
      };
    }
    const raw = snap.data();
    return {
      id: snap.id,
      display_name: String(raw.display_name || ""),
      created_at: toIso(raw.createdAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveProfile(displayName: string): Promise<void> {
  const owner = ownerId();
  const path = `profiles/${owner}`;
  const trimmed = displayName.trim().slice(0, 100);
  try {
    const ref = doc(db, "profiles", owner);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        display_name: trimmed,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: owner,
        display_name: trimmed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function uploadPhoto(
  file: File,
  folder: "pets" | "memories",
): Promise<string> {
  const owner = ownerId();
  const dataUrl = await compressPhoto(file);
  const id = crypto.randomUUID();
  const path = `pet_media/${id}`;
  try {
    await setDoc(doc(db, "pet_media", id), {
      owner_id: owner,
      folder,
      dataUrl,
      createdAt: serverTimestamp(),
    });
    mediaCache.set(id, dataUrl);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removePhoto(path: string): Promise<void> {
  if (!path || path.startsWith("https://") || path.startsWith("data:")) return;
  mediaCache.delete(path);
  try {
    await deleteDoc(doc(db, "pet_media", path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pet_media/${path}`);
  }
}

export async function signedPhoto(path: string): Promise<string> {
  if (!path) throw new Error("Missing photo path");
  if (path.startsWith("https://") || path.startsWith("data:")) return path;
  const cached = mediaCache.get(path);
  if (cached) return cached;
  const docPath = `pet_media/${path}`;
  try {
    const snap = await getDoc(doc(db, "pet_media", path));
    if (!snap.exists()) throw new Error("Photo not found");
    const dataUrl = String(snap.data().dataUrl || "");
    if (!dataUrl) throw new Error("Empty photo");
    mediaCache.set(path, dataUrl);
    return dataUrl;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function savePet(
  input: PetInput,
  file: File | null,
  previous?: Pet,
): Promise<Pet> {
  const owner = ownerId();
  const photoPath = file
    ? await uploadPhoto(file, "pets")
    : previous?.photo_path;
  if (!photoPath) throw new Error("USER:დაამატე შენი მეგობრის რეალური ფოტო.");

  const id = previous?.id || crypto.randomUUID();
  const path = `pets/${id}`;
  const cleanFields = {
    name: input.name.trim(),
    species: input.species,
    gender: input.gender,
    breed: input.breed.trim(),
    birth_date: input.birth_date,
    weight_kg: Number(input.weight_kg),
    microchip: input.microchip?.trim() || null,
    photo_path: photoPath,
  };

  try {
    const ref = doc(db, "pets", id);
    if (previous) {
      await updateDoc(ref, {
        ...cleanFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...cleanFields,
        owner_id: owner,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (file && previous?.photo_path && previous.photo_path !== photoPath) {
      await removePhoto(previous.photo_path).catch(() => undefined);
    }
    return {
      id,
      owner_id: owner,
      ...cleanFields,
      created_at: previous?.created_at || new Date().toISOString(),
    };
  } catch (error) {
    if (file) await removePhoto(photoPath).catch(() => undefined);
    handleFirestoreError(
      error,
      previous ? OperationType.UPDATE : OperationType.CREATE,
      path,
    );
  }
}

export async function deletePet(pet: Pet): Promise<void> {
  const owner = ownerId();
  try {
    const [vaxSnap, vetSnap, memSnap, walkSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, "vaccinations"),
          where("owner_id", "==", owner),
          where("pet_id", "==", pet.id),
          limit(200),
        ),
      ),
      getDocs(
        query(
          collection(db, "vet_contacts"),
          where("owner_id", "==", owner),
          where("pet_id", "==", pet.id),
          limit(200),
        ),
      ),
      getDocs(
        query(
          collection(db, "memories"),
          where("owner_id", "==", owner),
          where("pet_id", "==", pet.id),
          limit(200),
        ),
      ),
      getDocs(
        query(
          collection(db, "walk_sessions"),
          where("owner_id", "==", owner),
          where("pet_id", "==", pet.id),
          limit(200),
        ),
      ),
    ]);
    const mediaPaths = [
      pet.photo_path,
      ...memSnap.docs.map((item) => String(item.data().photo_path || "")),
    ].filter(Boolean);

    await Promise.all([
      ...vaxSnap.docs.map((item) => deleteDoc(item.ref)),
      ...vetSnap.docs.map((item) => deleteDoc(item.ref)),
      ...memSnap.docs.map((item) => deleteDoc(item.ref)),
      ...walkSnap.docs.map((item) => deleteDoc(item.ref)),
    ]);
    await deleteDoc(doc(db, "pets", pet.id));
    await Promise.all(
      mediaPaths.map((mediaPath) =>
        removePhoto(mediaPath).catch(() => undefined),
      ),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pets/${pet.id}`);
  }
}

export async function getPetData(petId: string): Promise<PetData> {
  const owner = ownerId();
  try {
    const [vaxSnap, vetSnap, memSnap, walkSnap, voucherSnap, activeSnap] =
      await withTransientRetry(() =>
        Promise.all([
          getDocs(
            query(
              collection(db, "vaccinations"),
              where("owner_id", "==", owner),
              where("pet_id", "==", petId),
              limit(200),
            ),
          ),
          getDocs(
            query(
              collection(db, "vet_contacts"),
              where("owner_id", "==", owner),
              where("pet_id", "==", petId),
              limit(200),
            ),
          ),
          getDocs(
            query(
              collection(db, "memories"),
              where("owner_id", "==", owner),
              where("pet_id", "==", petId),
              limit(200),
            ),
          ),
          getDocs(
            query(
              collection(db, "walk_sessions"),
              where("owner_id", "==", owner),
              where("pet_id", "==", petId),
              limit(200),
            ),
          ),
          getDocs(
            query(
              collection(db, "user_vouchers"),
              where("owner_id", "==", owner),
              where("pet_id", "==", petId),
              limit(100),
            ),
          ),
          getDocs(
            query(
              collection(db, "walk_sessions"),
              where("owner_id", "==", owner),
              where("ended_at", "==", null),
              limit(1),
            ),
          ),
        ]),
      );

    const vaccinations: Vaccination[] = vaxSnap.docs
      .map((item) => {
        const raw = item.data();
        return {
          id: item.id,
          owner_id: String(raw.owner_id),
          pet_id: String(raw.pet_id),
          vaccine_category: raw.vaccine_category
            ? String(raw.vaccine_category)
            : "",
          name: String(raw.name),
          manufacturer: raw.manufacturer ? String(raw.manufacturer) : "",
          batch_number: raw.batch_number ? String(raw.batch_number) : "",
          veterinarian: raw.veterinarian ? String(raw.veterinarian) : "",
          administered_on: String(raw.administered_on),
          due_on: raw.due_on ? String(raw.due_on) : null,
          clinic: String(raw.clinic || ""),
          notes: String(raw.notes || ""),
          created_at: toIso(raw.createdAt),
        };
      })
      .sort((a, b) => b.administered_on.localeCompare(a.administered_on));

    const vets: VetContact[] = vetSnap.docs
      .map((item) => {
        const raw = item.data();
        return {
          id: item.id,
          owner_id: String(raw.owner_id),
          pet_id: String(raw.pet_id),
          name: String(raw.name),
          clinic: String(raw.clinic || ""),
          phone: String(raw.phone),
          address: String(raw.address || ""),
          notes: String(raw.notes || ""),
          created_at: toIso(raw.createdAt),
        };
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    const memories: Memory[] = memSnap.docs
      .map((item) => {
        const raw = item.data();
        return {
          id: item.id,
          owner_id: String(raw.owner_id),
          pet_id: String(raw.pet_id),
          caption: String(raw.caption),
          photo_path: String(raw.photo_path),
          taken_on: String(raw.taken_on),
          created_at: toIso(raw.createdAt),
        };
      })
      .sort((a, b) => b.taken_on.localeCompare(a.taken_on));

    const mapWalk = (
      item: (typeof walkSnap.docs)[number],
    ): WalkSession => {
      const raw = item.data();
      return {
        id: item.id,
        owner_id: String(raw.owner_id),
        pet_id: String(raw.pet_id),
        mood: raw.mood as Mood,
        started_at: String(raw.started_at),
        ended_at: raw.ended_at ? String(raw.ended_at) : null,
        route: Array.isArray(raw.route) ? (raw.route as RoutePoint[]) : [],
        distance_m: Number(raw.distance_m || 0),
        paw_coins: Number(raw.paw_coins || 0),
      };
    };

    const activeWalk = activeSnap.docs[0] ? mapWalk(activeSnap.docs[0]) : null;
    const walks: WalkSession[] = walkSnap.docs
      .map(mapWalk)
      .sort((a, b) => b.started_at.localeCompare(a.started_at));

    const vouchers: Voucher[] = voucherSnap.docs
      .map((item) => {
        const raw = item.data();
        return {
          id: item.id,
          owner_id: String(raw.owner_id),
          pet_id: String(raw.pet_id),
          booth_id: String(raw.booth_id),
          code: String(raw.code),
          status: raw.status as Voucher["status"],
          expires_at: raw.expires_at ? String(raw.expires_at) : null,
          created_at: toIso(raw.createdAt),
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return { vaccinations, vets, memories, walks, vouchers, activeWalk };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `pets/${petId}/data`);
  }
}

export async function getWalk(id: string): Promise<WalkSession> {
  ownerId();
  const path = `walk_sessions/${id}`;
  try {
    const snap = await getDoc(doc(db, "walk_sessions", id));
    if (!snap.exists()) throw new Error("Walk not found");
    const raw = snap.data();
    return {
      id: snap.id,
      owner_id: String(raw.owner_id),
      pet_id: String(raw.pet_id),
      mood: raw.mood as Mood,
      started_at: String(raw.started_at),
      ended_at: raw.ended_at ? String(raw.ended_at) : null,
      route: Array.isArray(raw.route) ? (raw.route as RoutePoint[]) : [],
      distance_m: Number(raw.distance_m || 0),
      paw_coins: Number(raw.paw_coins || 0),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

type HealthInput = Omit<Vaccination, "id" | "owner_id" | "created_at">;
type VetInput = Omit<VetContact, "id" | "owner_id" | "created_at">;

export async function saveVaccination(
  input: HealthInput,
  id?: string,
): Promise<void> {
  const owner = ownerId();
  const docId = id || crypto.randomUUID();
  const path = `vaccinations/${docId}`;
  const cleanFields = {
    vaccine_category: (input.vaccine_category || "").trim().slice(0, 40),
    name: input.name.trim().slice(0, 160),
    manufacturer: (input.manufacturer || "").trim().slice(0, 120),
    batch_number: (input.batch_number || "").trim().slice(0, 80),
    veterinarian: (input.veterinarian || "").trim().slice(0, 120),
    administered_on: input.administered_on,
    due_on: input.due_on || null,
    clinic: input.clinic.trim().slice(0, 160),
    notes: input.notes.trim().slice(0, 2000),
  };
  try {
    const ref = doc(db, "vaccinations", docId);
    if (id) {
      await updateDoc(ref, {
        ...cleanFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        owner_id: owner,
        pet_id: input.pet_id,
        ...cleanFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      id ? OperationType.UPDATE : OperationType.CREATE,
      path,
    );
  }
}

export async function saveVet(input: VetInput, id?: string): Promise<void> {
  const owner = ownerId();
  const docId = id || crypto.randomUUID();
  const path = `vet_contacts/${docId}`;
  try {
    const ref = doc(db, "vet_contacts", docId);
    if (id) {
      await updateDoc(ref, {
        name: input.name,
        clinic: input.clinic,
        phone: input.phone,
        address: input.address,
        notes: input.notes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        owner_id: owner,
        pet_id: input.pet_id,
        name: input.name,
        clinic: input.clinic,
        phone: input.phone,
        address: input.address,
        notes: input.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      id ? OperationType.UPDATE : OperationType.CREATE,
      path,
    );
  }
}

export async function deleteRecord(
  table: "vaccinations" | "vet_contacts" | "memories",
  id: string,
): Promise<void> {
  ownerId();
  const path = `${table}/${id}`;
  try {
    await deleteDoc(doc(db, table, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveMemory(
  input: { pet_id: string; caption: string; taken_on: string },
  file: File | null,
  previous?: Memory,
): Promise<void> {
  const owner = ownerId();
  const photoPath = file
    ? await uploadPhoto(file, "memories")
    : previous?.photo_path;
  if (!photoPath) throw new Error("USER:ჯერ აირჩიე ფოტო.");
  const docId = previous?.id || crypto.randomUUID();
  const path = `memories/${docId}`;
  try {
    const ref = doc(db, "memories", docId);
    if (previous) {
      await updateDoc(ref, {
        caption: input.caption,
        photo_path: photoPath,
        taken_on: input.taken_on,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        owner_id: owner,
        pet_id: input.pet_id,
        caption: input.caption,
        photo_path: photoPath,
        taken_on: input.taken_on,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (file && previous?.photo_path && previous.photo_path !== photoPath) {
      await removePhoto(previous.photo_path).catch(() => undefined);
    }
  } catch (error) {
    if (file) await removePhoto(photoPath).catch(() => undefined);
    handleFirestoreError(
      error,
      previous ? OperationType.UPDATE : OperationType.CREATE,
      path,
    );
  }
}

export async function getBooths(pet: Pet): Promise<Booth[]> {
  ownerId();
  const path = "partner_booths";
  try {
    const snap = await getDocs(
      query(collection(db, path), where("is_active", "==", true), limit(50)),
    );
    const booths: Booth[] = snap.docs.map((item) => {
      const raw = item.data();
      return {
        id: item.id,
        name: String(raw.name),
        category: raw.category as Booth["category"],
        title: String(raw.title),
        description: String(raw.description),
        image_url: raw.image_url ? String(raw.image_url) : null,
        website: raw.website ? String(raw.website) : null,
        address: String(raw.address || ""),
        offer_label: String(raw.offer_label || ""),
        species: Array.isArray(raw.species) ? (raw.species as Booth["species"]) : [],
        breeds: Array.isArray(raw.breeds) ? (raw.breeds as string[]) : [],
        min_age_months: Number(raw.min_age_months || 0),
        max_age_months:
          raw.max_age_months !== null && raw.max_age_months !== undefined
            ? Number(raw.max_age_months)
            : null,
        starts_at: String(raw.starts_at),
        expires_at: raw.expires_at ? String(raw.expires_at) : null,
        is_active: Boolean(raw.is_active),
        voucher_limit:
          raw.voucher_limit !== null && raw.voucher_limit !== undefined
            ? Number(raw.voucher_limit)
            : null,
      };
    });
    const age = ageMonths(pet.birth_date);
    const now = Date.now();
    return booths.filter(
      (booth) =>
        (!booth.species.length || booth.species.includes(pet.species)) &&
        (!booth.breeds.length ||
          booth.breeds.some(
            (breed) =>
              breed.toLocaleLowerCase("ka-GE") ===
              pet.breed.toLocaleLowerCase("ka-GE"),
          )) &&
        age >= booth.min_age_months &&
        (booth.max_age_months === null || age <= booth.max_age_months) &&
        Date.parse(booth.starts_at) <= now &&
        (!booth.expires_at || Date.parse(booth.expires_at) > now),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function claimVoucher(
  boothId: string,
  petId: string,
): Promise<Voucher> {
  const owner = ownerId();
  const voucherId = `${owner}_${boothId}`;
  const path = `user_vouchers/${voucherId}`;
  try {
    const existingSnap = await getDoc(doc(db, "user_vouchers", voucherId));
    if (existingSnap.exists()) {
      const raw = existingSnap.data();
      return {
        id: existingSnap.id,
        owner_id: String(raw.owner_id),
        pet_id: String(raw.pet_id),
        booth_id: String(raw.booth_id),
        code: String(raw.code),
        status: raw.status as Voucher["status"],
        expires_at: raw.expires_at ? String(raw.expires_at) : null,
        created_at: toIso(raw.createdAt),
      };
    }
    const boothSnap = await getDoc(doc(db, "partner_booths", boothId));
    if (!boothSnap.exists() || !boothSnap.data().is_active) {
      throw new Error("USER:შეთავაზება ამოიწურა ან აღარ არის ხელმისაწვდომი.");
    }
    const code = crypto.randomUUID().replace(/-/g, "");
    const expiresAt = boothSnap.data().expires_at
      ? String(boothSnap.data().expires_at)
      : null;
    await setDoc(doc(db, "user_vouchers", voucherId), {
      owner_id: owner,
      pet_id: petId,
      booth_id: boothId,
      code,
      status: "active",
      expires_at: expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: voucherId,
      owner_id: owner,
      pet_id: petId,
      booth_id: boothId,
      code,
      status: "active",
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("USER:")) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function cancelVoucher(id: string): Promise<void> {
  ownerId();
  const path = `user_vouchers/${id}`;
  try {
    await updateDoc(doc(db, "user_vouchers", id), {
      status: "cancelled",
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function applyForBooth(input: {
  business_name: string;
  contact_name: string;
  email: string;
  phone: string;
  category: "clinic" | "shop";
  message: string;
}): Promise<void> {
  const owner = ownerId();
  const id = crypto.randomUUID();
  const path = `partner_applications/${id}`;
  try {
    await setDoc(doc(db, "partner_applications", id), {
      owner_id: owner,
      ...input,
      status: "pending",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function startWalk(petId: string): Promise<WalkSession> {
  const owner = ownerId();
  const id = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const path = `walk_sessions/${id}`;
  const defaultMood: Mood = "friendly";
  try {
    await setDoc(doc(db, "walk_sessions", id), {
      owner_id: owner,
      pet_id: petId,
      mood: defaultMood,
      started_at: startedAt,
      ended_at: null,
      route: [],
      distance_m: 0,
      paw_coins: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      owner_id: owner,
      pet_id: petId,
      mood: defaultMood,
      started_at: startedAt,
      ended_at: null,
      route: [],
      distance_m: 0,
      paw_coins: 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWalk(
  id: string,
  route: RoutePoint[],
  finish = false,
): Promise<WalkSession> {
  ownerId();
  const path = `walk_sessions/${id}`;
  const cleanRoute = route.map((point) => ({
    lat: point.lat,
    lng: point.lng,
    timestamp: point.timestamp,
    accuracy: point.accuracy,
    ...(point.segment_start ? { segment_start: true } : {}),
  }));
  const distance_m = Math.trunc(routeDistance(cleanRoute) * 100) / 100;
  const paw_coins = finish ? Math.floor(distance_m / 10) : 0;
  const ended_at = finish ? new Date().toISOString() : null;
  try {
    const ref = doc(db, "walk_sessions", id);
    await updateDoc(ref, {
      route: cleanRoute,
      distance_m,
      paw_coins,
      ...(finish ? { ended_at } : {}),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    const raw = snap.data() || {};
    return {
      id,
      owner_id: String(raw.owner_id || ""),
      pet_id: String(raw.pet_id || ""),
      mood: (raw.mood as Mood) || "friendly",
      started_at: String(raw.started_at || new Date().toISOString()),
      ended_at,
      route: cleanRoute,
      distance_m,
      paw_coins,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWalk(id: string): Promise<void> {
  ownerId();
  const path = `walk_sessions/${id}`;
  try {
    await deleteDoc(doc(db, "walk_sessions", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
