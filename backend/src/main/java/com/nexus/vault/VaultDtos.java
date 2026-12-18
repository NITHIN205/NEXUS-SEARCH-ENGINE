package com.nexus.vault;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

public final class VaultDtos {
    private VaultDtos() {
    }

    public record RegisterRequest(@NotBlank @Email @Size(max = 320) String email,
                                  @NotBlank @Size(max = 120) String name,
                                  @NotBlank @Size(min = 8, max = 200, message = "Password must be at least 8 characters.") String password) {
    }

    public record LoginRequest(@NotBlank String email, @NotBlank String password) {
    }

    public record UserDto(long id, String email, String name) {
    }

    public record SessionResponse(String token, Instant expiresAt, UserDto user, List<WorkspaceDto> workspaces) {
    }

    public record MeResponse(UserDto user, List<WorkspaceDto> workspaces) {
    }

    public record WorkspaceDto(long id, String name, String role, long documents, int members, Instant createdAt, boolean personal) {
    }

    public record CreateWorkspaceRequest(@NotBlank @Size(max = 120) String name) {
    }

    public record MemberDto(long userId, String email, String name, String role, Instant addedAt) {
    }

    public record AddMemberRequest(@NotBlank @Email String email, @NotBlank String role) {
    }

    public record AuditEntry(long id, Instant at, String userEmail, String action, Long documentId, String detail, String ip) {
    }

    public record TicketRequest(long documentId) {
    }

    public record TicketResponse(String ticket, Instant expiresAt) {
    }
}
