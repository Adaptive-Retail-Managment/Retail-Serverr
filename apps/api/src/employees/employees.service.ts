import { userName } from '../common/user-name';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MembershipService } from '../business/services/membership.service';
import { EmailService } from '../email/email.service';
import type {
  CreateEmployeeDto,
  CreateInvitationDto,
  EmployeeQueryDto,
  EmployeeResponseDto,
  InvitationResponseDto,
  PendingInvitationResponseDto,
  UpdateEmployeeDto,
} from './dto/employee.dto';

const INVITATION_TTL_DAYS = 7;
const TERMINAL_STATUSES = new Set(['TERMINATED']);

interface EmployeeWithRelations {
  id: string;
  businessId: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  status: string;
  hiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  branchAssignments: {
    branch: { id: string; name: string };
  }[];
}

/**
 * Employees module — HR records plus digital-account invitations.
 *
 tenants are isolated by `businessId` on every query; the route guards
 * (BusinessAccessGuard + PermissionGuard with `employees.manage`) enforce
 * authentication and permission before this service runs.
 */
@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  private toResponse(e: EmployeeWithRelations, roleCode?: string): EmployeeResponseDto {
    return {
      id: e.id,
      businessId: e.businessId,
      employeeCode: e.employeeCode,
      fullName: e.fullName,
      phone: e.phone ?? undefined,
      email: e.email ?? undefined,
      status: e.status,
      hiredAt: e.hiredAt?.toISOString().slice(0, 10),
      createdAt: e.createdAt.toISOString(),
      updatedAt: e.updatedAt.toISOString(),
      roleCode,
      branches: e.branchAssignments.map((ba) => ({
        id: ba.branch.id,
        name: ba.branch.name,
      })),
    };
  }

  /** Role codes for employees that have a linked user account. */
  private async roleCodesFor(
    businessId: string,
    userIds: (string | null)[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((u): u is string => !!u))];
    if (ids.length === 0) return new Map();
    const memberships = await this.prisma.membership.findMany({
      where: { businessId, userId: { in: ids }, status: 'ACTIVE' },
      select: { userId: true, role: { select: { code: true } } },
    });
    return new Map(memberships.map((m) => [m.userId, m.role.code]));
  }

  private async validateBranches(businessId: string, branchIds: string[]): Promise<void> {
    if (branchIds.length === 0) return;
    const count = await this.prisma.branch.count({
      where: { businessId, id: { in: branchIds }, isActive: true },
    });
    if (count !== new Set(branchIds).size) {
      throw new BadRequestException('One or more branches are invalid for this business');
    }
  }

  private async nextEmployeeCode(businessId: string): Promise<string> {
    const count = await this.prisma.employee.count({ where: { businessId } });
    for (let i = count + 1; i < count + 1000; i++) {
      const code = `EMP-${String(i).padStart(4, '0')}`;
      const exists = await this.prisma.employee.findFirst({
        where: { businessId, employeeCode: code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw new ConflictException('Could not allocate an employee code');
  }

  async list(businessId: string, query: EmployeeQueryDto): Promise<EmployeeResponseDto[]> {
    const employees = (await this.prisma.employee.findMany({
      where: {
        businessId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                { fullName: { contains: query.search, mode: 'insensitive' } },
                { employeeCode: { contains: query.search, mode: 'insensitive' } },
                { email: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        branchAssignments: {
          where: { endAt: null },
          include: { branch: { select: { id: true, name: true } } },
        },
      },
      orderBy: { employeeCode: 'asc' },
    })) as EmployeeWithRelations[];

    const roles = await this.roleCodesFor(
      businessId,
      employees.map((e) => e.userId),
    );
    return employees.map((e) => this.toResponse(e, e.userId ? roles.get(e.userId) : undefined));
  }

  async get(businessId: string, employeeId: string): Promise<EmployeeResponseDto> {
    const employee = (await this.prisma.employee.findFirst({
      where: { businessId, id: employeeId },
      include: {
        branchAssignments: {
          where: { endAt: null },
          include: { branch: { select: { id: true, name: true } } },
        },
      },
    })) as EmployeeWithRelations | null;
    if (!employee) throw new NotFoundException('Employee not found');
    const roles = await this.roleCodesFor(businessId, [employee.userId]);
    return this.toResponse(employee, employee.userId ? roles.get(employee.userId) : undefined);
  }

  async create(businessId: string, dto: CreateEmployeeDto): Promise<EmployeeResponseDto> {
    await this.validateBranches(businessId, dto.branchIds ?? []);

    const employeeCode = dto.employeeCode?.trim() || (await this.nextEmployeeCode(businessId));
    const clash = await this.prisma.employee.findFirst({
      where: { businessId, employeeCode },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Employee code already exists');

    try {
      const created = (await this.prisma.employee.create({
        data: {
          businessId,
          userId: null,
          employeeCode,
          fullName: dto.fullName.trim(),
          phone: dto.phone,
          email: dto.email?.toLowerCase(),
          hiredAt: dto.hiredAt ? new Date(dto.hiredAt) : undefined,
          branchAssignments: dto.branchIds?.length
            ? {
                create: dto.branchIds.map((branchId) => ({ businessId, branchId })),
              }
            : undefined,
        },
        include: {
          branchAssignments: {
            include: { branch: { select: { id: true, name: true } } },
          },
        },
      })) as EmployeeWithRelations;
      return this.toResponse(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Employee code already exists');
      }
      throw error;
    }
  }

  async update(
    businessId: string,
    employeeId: string,
    dto: UpdateEmployeeDto,
  ): Promise<EmployeeResponseDto> {
    const existing = await this.prisma.employee.findFirst({
      where: { businessId, id: employeeId },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('Employee not found');
    if (existing.status === 'TERMINATED') {
      throw new BadRequestException('Terminated employees cannot be edited');
    }
    if (dto.branchIds) await this.validateBranches(businessId, dto.branchIds);

    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { businessId_id: { businessId, id: employeeId } },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.email !== undefined ? { email: dto.email?.toLowerCase() || null } : {}),
          ...(dto.hiredAt !== undefined
            ? { hiredAt: dto.hiredAt ? new Date(dto.hiredAt) : null }
            : {}),
        },
      });

      if (dto.branchIds) {
        const wanted = new Set(dto.branchIds);
        const current = await tx.employeeBranchAssignment.findMany({
          where: { businessId, employeeId, endAt: null },
          select: { id: true, branchId: true },
        });
        const currentIds = new Set(current.map((c) => c.branchId));
        const toEnd = current.filter((c) => !wanted.has(c.branchId)).map((c) => c.id);
        const toAdd = dto.branchIds.filter((id) => !currentIds.has(id));
        if (toEnd.length > 0) {
          await tx.employeeBranchAssignment.updateMany({
            where: { id: { in: toEnd } },
            data: { endAt: new Date() },
          });
        }
        if (toAdd.length > 0) {
          await tx.employeeBranchAssignment.createMany({
            data: toAdd.map((branchId) => ({ businessId, employeeId, branchId })),
          });
        }
      }
    });

    return this.get(businessId, employeeId);
  }

  async setStatus(
    businessId: string,
    employeeId: string,
    status: 'ACTIVE' | 'SUSPENDED' | 'TERMINATED',
    actorUserId?: string,
  ): Promise<EmployeeResponseDto> {
    const existing = await this.prisma.employee.findFirst({
      where: { businessId, id: employeeId },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('Employee not found');
    if (existing.status === status) return this.get(businessId, employeeId);
    if (TERMINAL_STATUSES.has(existing.status)) {
      throw new BadRequestException('Terminated employees cannot change status');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { businessId_id: { businessId, id: employeeId } },
        data: {
          status,
          deactivatedAt: status === 'ACTIVE' ? null : new Date(),
        },
      });
      await tx.employmentStatusHistory.create({
        data: {
          employeeId,
          status,
          reason: `changed from ${existing.status}`,
          changedByUserId: actorUserId,
        },
      });
    });

    this.logger.log(`Employee ${employeeId} status ${existing.status} -> ${status}`);
    return this.get(businessId, employeeId);
  }

  async invite(
    userId: string,
    businessId: string,
    dto: CreateInvitationDto,
  ): Promise<InvitationResponseDto> {
    const membership = await this.membershipService.validateBusinessAccess(userId, businessId);

    // Ownership is never delegable: the OWNER role is established only at
    // business creation. Invitations may grant MANAGER,
    // CASHIER or staff-level roles — never OWNER.
    if (dto.roleCode.trim().toUpperCase() === 'OWNER') {
      throw new BadRequestException('The OWNER role cannot be granted via invitation');
    }

    const roleCode = dto.roleCode.trim().toUpperCase();
    const role = await this.prisma.role.findFirst({
      where: {
        code: roleCode,
        OR: [{ businessId }, { businessId: null, isSystem: true }],
      },
      orderBy: { businessId: 'desc' },
      select: { id: true, code: true, businessId: true },
    });
    if (!role) throw new BadRequestException(`Unknown role code: ${dto.roleCode}`);

    let email = dto.email.toLowerCase();

    // When the invite targets an existing employee record, the invitation
    // email must be that employee's email so acceptance can link the
    // digital account back to the same record instead of duplicating it.
    if (dto.employeeId) {
      const employee = await this.prisma.employee.findFirst({
        where: { businessId, id: dto.employeeId },
        select: { id: true, email: true, userId: true, status: true },
      });
      if (!employee) throw new NotFoundException('Employee not found');
      if (employee.userId) {
        throw new ConflictException('Employee already has a digital account');
      }
      if (employee.status === 'TERMINATED') {
        throw new BadRequestException('Terminated employees cannot be invited');
      }
      if (employee.email) {
        email = employee.email.toLowerCase();
      } else {
        // Adopt the provided email on the employee record so the
        // accept-time email match can find it.
        await this.prisma.employee.update({
          where: { businessId_id: { businessId, id: employee.id } },
          data: { email },
        });
      }
    }

    const pending = await this.prisma.invitation.findFirst({
      where: { businessId, email, status: 'PENDING' },
      select: { id: true },
    });
    if (pending) throw new ConflictException('A pending invitation already exists for this email');

    if (dto.branchIds?.length) {
      await this.validateBranches(businessId, dto.branchIds);
      // Also validate that the inviter has access to these branches
      await this.membershipService.validateInvitationBranchAccess(
        userId,
        businessId,
        dto.branchIds,
      );
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000);

    const invitation = await this.prisma.invitation.create({
      data: {
        businessId,
        email,
        roleId: role.id,
        roleBusinessId: role.businessId,
        invitedByMembershipId: membership.membershipId,
        tokenHash,
        expiresAt,
        branchAssignments: dto.branchIds ?? [],
      },
      select: {
        id: true,
        email: true,
        status: true,
        expiresAt: true,
        role: { select: { code: true, name: true } },
        invitedBy: {
          select: {
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    // Send invitation email unless the caller deferred it — the invitation
    // stays PENDING and the email can be sent later via resend.
    if (dto.sendEmail !== false) {
      // Get business name and branch names for the email
      const business = await this.prisma.business.findUnique({
        where: { id: businessId },
        select: { name: true },
      });

      const branches = dto.branchIds?.length
        ? await this.prisma.branch.findMany({
            where: { businessId, id: { in: dto.branchIds }, isActive: true },
            select: { name: true },
          })
        : [];

      const branchNames = branches.map((b) => b.name);

      // Send invitation email - this must succeed for invitation to be created
      const appBaseUrl = this.config.get<string>('APP_BASE_URL');
      const invitationUrl = `${appBaseUrl}/accept-invitation?token=${token}`;
      const inviterName = invitation.invitedBy?.user
        ? userName(invitation.invitedBy.user)
        : 'A team member';

      await this.email.sendInvitationEmail(
        invitation.email,
        inviterName,
        business?.name || 'Adaptive Retail',
        invitation.role.name,
        invitationUrl,
        branchNames,
      );

      this.logger.log(`Invitation email sent to ${invitation.email}`);
    } else {
      this.logger.log(
        `Invitation ${invitation.id} created for ${email} in business ${businessId} (email deferred)`,
      );
    }
    return {
      id: invitation.id,
      email: invitation.email,
      roleCode: invitation.role.code,
      status: invitation.status,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  /** List pending invitations — powers the "send invite later" flow. */
  async listInvitations(businessId: string): Promise<PendingInvitationResponseDto[]> {
    const invitations = await this.prisma.invitation.findMany({
      where: { businessId, status: 'PENDING' },
      include: { role: { select: { code: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return invitations.map((i) => ({
      id: i.id,
      email: i.email,
      roleCode: i.role.code,
      branchIds: (i.branchAssignments as string[]) ?? [],
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
    }));
  }

  async revokeInvitation(
    actorUserId: string,
    businessId: string,
    invitationId: string,
  ): Promise<{ message: string }> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { businessId, id: invitationId },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Can only revoke pending invitations');
    }

    await this.prisma.invitation.update({
      where: { id: invitationId },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    this.logger.log(`Invitation ${invitationId} revoked by user ${actorUserId}`);
    return { message: 'Invitation revoked successfully' };
  }

  async resendInvitation(
    actorUserId: string,
    businessId: string,
    invitationId: string,
  ): Promise<{ message: string }> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { businessId, id: invitationId },
      include: {
        business: { select: { name: true } },
        role: { select: { name: true } },
        invitedBy: {
          include: {
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Can only resend pending invitations');
    }

    // Generate new token and extend expiry
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000);

    await this.prisma.invitation.update({
      where: { id: invitationId },
      data: { tokenHash, expiresAt },
    });

    // Send new email
    const appBaseUrl = this.config.get<string>('APP_BASE_URL');
    const invitationUrl = `${appBaseUrl}/accept-invitation?token=${token}`;
    const inviterName = invitation.invitedBy?.user
      ? userName(invitation.invitedBy.user)
      : 'A team member';

    await this.email.sendInvitationEmail(
      invitation.email,
      inviterName,
      invitation.business.name,
      invitation.role.name,
      invitationUrl,
    );

    this.logger.log(
      `Invitation ${invitationId} resent to ${invitation.email} by user ${actorUserId}`,
    );
    return { message: 'Invitation email resent successfully' };
  }
}
