-- Add branchAssignments field to Invitation to store branch IDs for invitees
-- This will be applied when the invitation is accepted
ALTER TABLE "Invitation" ADD COLUMN "branchAssignments" JSONB DEFAULT '[]';
