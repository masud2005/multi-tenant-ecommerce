import { apiClient } from './api-client';
import type { ApiResponse, PaginatedMeta } from '@/types';
import type {
  StaffMember,
  StaffRole,
  StaffListResponseData,
  QueryStaffParams,
  InviteStaffPayload,
  UpdateStaffPayload,
  CreateRolePayload,
  UpdateRolePayload,
} from '@/types/staff';

export interface ValidatedInviteData {
  valid: boolean;
  email: string;
  name?: string | null;
  roleName: string;
  roleDescription?: string | null;
  storeName: string;
  storeSlug: string;
  permissions: Record<string, string[]>;
}

export interface AcceptInviteResponseData {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    tenantId: string;
    staffRole?: string;
  };
  store: {
    id: string;
    name: string;
    slug: string;
  };
  redirectUrl: string;
}

// Raw shape of GET /owner/staff/members (data keeps its legacy object shape)
interface BackendStaffMember extends Partial<StaffMember> {
  id: string;
  role?: string;
  roleDetails?: {
    name?: string;
    description?: string | null;
    isSystem?: boolean;
    permissions?: StaffMember['permissions'];
  } | null;
  twoFactor?: boolean;
  lastActiveAt?: string | null;
}

interface BackendStaffListData {
  members: BackendStaffMember[];
  total?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
  counts?: Partial<Record<'total' | 'active' | 'invited' | 'deactivated' | 'rolesCount', number>>;
  counters?: StaffListResponseData['counters'];
}

// Map the backend member fields (role, twoFactor, lastActiveAt) onto StaffMember
function normalizeStaffMember(m: BackendStaffMember): StaffMember {
  return {
    ...m,
    userId: m.userId ?? '',
    name: m.name ?? '',
    email: m.email ?? '',
    isOwner: Boolean(m.isOwner),
    status: m.status ?? 'active',
    twoFactorEnabled: m.twoFactorEnabled ?? Boolean(m.twoFactor),
    roleId: m.roleId ?? null,
    roleName: m.roleName ?? m.role ?? m.roleDetails?.name ?? '',
    roleDescription: m.roleDescription ?? m.roleDetails?.description ?? null,
    isSystemRole: m.isSystemRole ?? Boolean(m.roleDetails?.isSystem),
    permissions: m.permissions ?? m.roleDetails?.permissions ?? {},
    lastActive: m.lastActive ?? m.lastActiveAt ?? null,
    joinedAt: m.joinedAt ?? null,
    createdAt: m.createdAt ?? '',
    updatedAt: m.updatedAt ?? m.createdAt ?? '',
  };
}

export const staffService = {
  // ---------------------------------------------------------------------------
  // 1. Staff Members Management (/owner/staff/members)
  // ---------------------------------------------------------------------------

  /**
   * Fetch all staff members for the current store with pagination, search, status, and role filters.
   */
  async getStaffMembers(
    params: QueryStaffParams = {},
  ): Promise<ApiResponse<StaffListResponseData>> {
    const query = new URLSearchParams();
    if (params.search?.trim()) query.set('search', params.search.trim());
    // The backend filters by role ID (`roleId`); `role` is the legacy name of the same filter
    const roleId = (params.roleId ?? params.role)?.trim();
    if (roleId) query.set('roleId', roleId);
    if (params.status?.trim()) query.set('status', params.status.trim());
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    // sortBy / sortOrder / tenantId are not accepted by /owner/staff/members
    // (the API rejects unknown query params), so they are not sent.

    const queryString = query.toString();
    const endpoint = `/owner/staff/members${queryString ? `?${queryString}` : ''}`;
    const res = await apiClient.get<
      ApiResponse<BackendStaffListData | undefined> & { meta?: PaginatedMeta }
    >(endpoint);

    const raw = res?.data;
    if (!raw || !Array.isArray(raw.members)) {
      return res as unknown as ApiResponse<StaffListResponseData>;
    }

    const members = raw.members.map(normalizeStaffMember);
    const total = Number(raw.counts?.total ?? raw.total ?? members.length) || 0;
    const page = Number(res.meta?.page ?? raw.page ?? params.page) || 1;
    const limit = Number(res.meta?.limit ?? raw.limit ?? params.limit) || 50;
    const totalPages = Number(res.meta?.totalPages ?? raw.totalPages) || Math.ceil(total / limit);

    return {
      ...res,
      data: {
        members,
        counters: raw.counters ?? {
          total,
          active: Number(raw.counts?.active) || 0,
          invited: Number(raw.counts?.invited) || 0,
          deactivated: Number(raw.counts?.deactivated) || 0,
          seatsUsed: total,
          maxSeats: 0,
        },
        meta: res.meta ?? {
          total: Number(raw.total ?? total) || 0,
          page,
          limit,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
      },
    };
  },

  /**
   * Invite or create a new staff member and assign their initial store role.
   */
  async inviteStaff(payload: InviteStaffPayload): Promise<ApiResponse<StaffMember>> {
    return apiClient.post<ApiResponse<StaffMember>>('/owner/staff/invite', payload);
  },

  /**
   * Resend invitation email to a pending invited staff member.
   */
  async resendInvite(id: string): Promise<ApiResponse<null>> {
    return apiClient.post<ApiResponse<null>>(`/owner/staff/members/${id}/resend`, {});
  },

  /**
   * Update staff member role assignment, status (active/deactivated), or profile details.
   */
  async updateStaffMember(
    id: string,
    payload: UpdateStaffPayload,
  ): Promise<ApiResponse<StaffMember>> {
    return apiClient.patch<ApiResponse<StaffMember>>(`/owner/staff/members/${id}`, payload);
  },

  /**
   * Soft-delete/remove a staff member from the current store.
   */
  async removeStaffMember(id: string): Promise<ApiResponse<null>> {
    return apiClient.delete<ApiResponse<null>>(`/owner/staff/members/${id}`);
  },

  // ---------------------------------------------------------------------------
  // 2. Roles & Permission Matrices Management (/owner/staff/roles)
  // ---------------------------------------------------------------------------

  /**
   * Fetch all default system and custom roles along with their full permission matrices.
   */
  async getRoles(tenantId?: string): Promise<ApiResponse<StaffRole[]>> {
    const endpoint = tenantId
      ? `/owner/staff/roles?tenantId=${encodeURIComponent(tenantId)}`
      : '/owner/staff/roles';
    return apiClient.get<ApiResponse<StaffRole[]>>(endpoint);
  },

  /**
   * Create a new custom staff role with modular permission matrix.
   */
  async createRole(payload: CreateRolePayload): Promise<ApiResponse<StaffRole>> {
    return apiClient.post<ApiResponse<StaffRole>>('/owner/staff/roles', payload);
  },

  /**
   * Update role metadata (name, description) or granular permission matrix.
   */
  async updateRole(
    id: string,
    payload: UpdateRolePayload,
  ): Promise<ApiResponse<StaffRole>> {
    return apiClient.patch<ApiResponse<StaffRole>>(`/owner/staff/roles/${id}`, payload);
  },

  /**
   * Delete a custom staff role (System default roles are protected).
   */
  async deleteRole(id: string): Promise<ApiResponse<null>> {
    return apiClient.delete<ApiResponse<null>>(`/owner/staff/roles/${id}`);
  },

  // ---------------------------------------------------------------------------
  // 3. Public Staff Invite Acceptance (/auth/staff)
  // ---------------------------------------------------------------------------

  /**
   * Validate a staff invitation token received via email.
   */
  async validateStaffInvite(token: string): Promise<ApiResponse<ValidatedInviteData>> {
    return apiClient.get<ApiResponse<ValidatedInviteData>>(
      `/auth/staff/invite?token=${encodeURIComponent(token)}`
    );
  },

  /**
   * Accept staff invitation, set initial password, and auto-authenticate.
   */
  async acceptStaffInvite(payload: {
    token: string;
    password: string;
    name?: string;
  }): Promise<ApiResponse<AcceptInviteResponseData>> {
    return apiClient.post<ApiResponse<AcceptInviteResponseData>>(
      '/auth/staff/accept-invite',
      payload
    );
  },
};
