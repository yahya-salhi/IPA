import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  authSessionSchema,
  loginRequestSchema,
  type AuthSession,
  type LoginRequest,
} from "@ipa/contracts";
import { ApiError, apiFetch } from "../../api/api-client";

export const sessionKeys = {
  me: ["auth", "me"] as const,
};

export async function fetchSession(): Promise<AuthSession> {
  return authSessionSchema.parse(await apiFetch("/api/auth/me"));
}

export async function login(input: LoginRequest): Promise<AuthSession> {
  return authSessionSchema.parse(
    await apiFetch("/api/auth/login", { method: "POST", body: input }),
  );
}

export async function logout(): Promise<void> {
  await apiFetch("/api/auth/logout", { method: "POST" });
}

/**
 * Current session or `null` when unauthenticated. The role and identity come
 * from server session claims — the UI only displays them.
 */
export function useSession() {
  return useQuery({
    queryKey: sessionKeys.me,
    queryFn: async (): Promise<AuthSession | null> => {
      try {
        return await fetchSession();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return null;
        }
        throw error;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: login,
    onSuccess: (session) => {
      queryClient.setQueryData(sessionKeys.me, session);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
    },
  });
}

// loginRequestSchema is re-exported for form wiring so the form and the API
// validate with the exact same French copy.
export { loginRequestSchema };
