import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  doc,
  getDocFromServer,
  initializeFirestore,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  {
    experimentalForceLongPolling: true,
    ignoreUndefinedProperties: true,
  },
  firebaseConfig.firestoreDatabaseId,
);
export const auth = getAuth(app);
export const isConfigured = Boolean(
  firebaseConfig.projectId &&
    firebaseConfig.apiKey &&
    firebaseConfig.firestoreDatabaseId,
);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("the client is offline")
    ) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
void testConnection();

export const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
} as const;

export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function errorMessage(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String(error.message)
        : "";
  const code =
    typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "";

  if (error instanceof Error && message.startsWith("USER:"))
    return message.slice(5);

  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request")
    return "ავტორიზაციის ფანჯარა დაიხურა. სცადე თავიდან.";
  if (code === "auth/popup-blocked")
    return "ბრაუზერმა დაბლოკა შესვლის ფანჯარა (Popup). გთხოვ, დაუშვი pop-up ამ საიტისთვის და სცადე ხელახლა.";
  if (code === "auth/email-already-in-use")
    return "ეს ელფოსტა უკვე რეგისტრირებულია. სცადე შესვლა ან პაროლის აღდგენა.";
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found"
  )
    return "ელფოსტა ან პაროლი არასწორია.";
  if (code === "auth/weak-password")
    return "პაროლი უნდა შედგებოდეს მინიმუმ 6 სიმბოლოსგან.";
  if (code === "auth/invalid-email")
    return "გთხოვ, მიუთითე სწორი ელფოსტის მისამართი.";
  if (code === "auth/operation-not-allowed")
    return "ელფოსტით შესვლა ამ ეტაპზე ჩართული არ არის Firebase Console-ში. გამოიყენე Google-ით შესვლა.";
  if (code === "auth/requires-recent-login")
    return "უსაფრთხოებისთვის საჭიროა ხელახლა შესვლა ანგარიშში.";
  if (
    code === "auth/network-request-failed" ||
    code === "unavailable" ||
    /fetch|network|offline|unavailable/i.test(message)
  )
    return "კავშირი ვერ დამყარდა. გადაამოწმე ინტერნეტი და სცადე ხელახლა.";
  if (code === "auth/too-many-requests" || /too many requests/i.test(message))
    return "მოთხოვნები ძალიან სწრაფად იგზავნება. ცოტა ხანში სცადე ხელახლა.";
  if (code === "auth/unauthorized-domain")
    return "ეს დომენი ჯერ არ არის დამატებული Firebase-ის დაშვებულ მისამართებში.";
  if (
    code === "permission-denied" ||
    /permission|insufficient permissions/i.test(message)
  )
    return "ამ მოქმედებისთვის საჭიროა დადასტურებული ანგარიში და შესაბამისი წვდომა.";

  return "მოქმედება ვერ შესრულდა. შენახული მონაცემები არ შეცვლილა. სცადე ხელახლა.";
}
