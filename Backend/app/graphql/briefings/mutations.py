"""GraphQL mutations for briefing templates and briefings."""

from uuid import UUID

import strawberry

from app.core.permissions import Perm
from app.graphql.briefings.types import (
    BriefingTemplateType,
    BriefingType,
    CreateBriefingTemplateInput,
    GenerateBriefingInput,
    UpdateBriefingInput,
    UpdateBriefingTemplateInput,
)
from app.graphql.context import check_permission, require_platform_identity
from app.repositories.briefings_repository import (
    briefing_repository,
    briefing_template_repository,
)


def _update_fields(input) -> dict:
    """Collect provided (non-None) content/tags/state fields, mapping the state enum to str."""
    obj_in: dict = {}
    if input.content is not None:
        obj_in["content"] = input.content
    if input.tags is not None:
        obj_in["tags"] = input.tags
    if input.state is not None:
        obj_in["state"] = input.state.value
    return obj_in


# ADR-472: a gov team reads templates and drafts from them; writing one stays a platform identity's.
_TEMPLATES_ARE_PLATFORMS = (
    "A team cannot create or edit a briefing template; draft a briefing from one instead."
)


@strawberry.type
class BriefingMutation:
    """Mutations for creating, generating, editing, publishing, taking down, and removing briefings."""

    @strawberry.mutation
    async def create_briefing_template(
        self, info: strawberry.types.Info, input: CreateBriefingTemplateInput
    ) -> BriefingTemplateType:
        """Create a briefing template. Requires pre_departure.publish and a platform identity (ADR-472)."""
        await check_permission(info, Perm.PREDEP_PUBLISH)
        require_platform_identity(info, _TEMPLATES_ARE_PLATFORMS)
        t = await briefing_template_repository.create(
            info.context["db"],
            obj_in={
                "content": input.content,
                "tags": input.tags,
                "state": input.state.value,
                "created_by": str(info.context["user"].uuid),
            },
        )
        return BriefingTemplateType.from_model(t)

    @strawberry.mutation
    async def update_briefing_template(
        self, info: strawberry.types.Info, uuid: UUID, input: UpdateBriefingTemplateInput
    ) -> BriefingTemplateType:
        """Edit a briefing template: pre_departure.edit, .publish and a platform identity (ADR-472)."""
        await check_permission(info, Perm.PREDEP_EDIT)
        await check_permission(info, Perm.PREDEP_PUBLISH)
        require_platform_identity(info, _TEMPLATES_ARE_PLATFORMS)
        db = info.context["db"]
        t = await briefing_template_repository.get_by_uuid_active(db, uuid)
        if not t:
            raise ValueError("Briefing template not found")
        t = await briefing_template_repository.update(db, db_obj=t, obj_in=_update_fields(input))
        return BriefingTemplateType.from_model(t)

    @strawberry.mutation
    async def delete_briefing_template(self, info: strawberry.types.Info, uuid: UUID) -> bool:
        """Soft-delete a briefing template. Requires pre_departure.delete."""
        await check_permission(info, Perm.PREDEP_DELETE)
        db = info.context["db"]
        t = await briefing_template_repository.get_by_uuid_active(db, uuid)
        if not t:
            raise ValueError("Briefing template not found")
        await briefing_template_repository.soft_delete(db, db_obj=t)
        return True

    @strawberry.mutation
    async def generate_briefing(
        self, info: strawberry.types.Info, input: GenerateBriefingInput
    ) -> BriefingType:
        """Generate a draft briefing, seeded from a template or another briefing; requires pre_departure.edit.

        Seeding from a template also requires pre_departure.publish, since reading a template does.
        """
        await check_permission(info, Perm.PREDEP_EDIT)
        if input.template_uuid is not None:
            await check_permission(info, Perm.PREDEP_PUBLISH)
        b = await briefing_repository.generate_briefing(
            info.context["db"],
            created_by=str(info.context["user"].uuid),
            template_uuid=input.template_uuid,
            source_uuid=input.source_briefing_uuid,
            content=input.content,
            tags=input.tags,
            state=input.state.value if input.state else None,
        )
        return BriefingType.from_model(b)

    @strawberry.mutation
    async def update_briefing(
        self, info: strawberry.types.Info, uuid: UUID, input: UpdateBriefingInput
    ) -> BriefingType:
        """Edit a draft briefing; published and inactive ones are read-only. Requires pre_departure.edit."""
        await check_permission(info, Perm.PREDEP_EDIT)
        db = info.context["db"]
        b = await briefing_repository.get_by_uuid_active(db, uuid, for_update=True)
        if not b:
            raise ValueError("Briefing not found")
        if b.status != "draft":
            raise ValueError("Only a draft can be edited")
        obj_in = _update_fields(input) | {"updated_by": str(info.context["user"].uuid)}
        b = await briefing_repository.update(db, db_obj=b, obj_in=obj_in)
        return BriefingType.from_model(b)

    @strawberry.mutation
    async def publish_briefing(self, info: strawberry.types.Info, uuid: UUID) -> BriefingType:
        """Publish a draft, replacing its state's live version. Requires pre_departure.publish."""
        await check_permission(info, Perm.PREDEP_PUBLISH)
        b = await briefing_repository.publish(
            info.context["db"], uuid=uuid, actor_uuid=str(info.context["user"].uuid)
        )
        return BriefingType.from_model(b)

    @strawberry.mutation
    async def take_down_briefing(self, info: strawberry.types.Info, uuid: UUID) -> BriefingType:
        """Take down a live briefing, leaving its state with none public. Requires pre_departure.edit."""
        await check_permission(info, Perm.PREDEP_EDIT)
        db = info.context["db"]
        b = await briefing_repository.get_by_uuid_active(db, uuid, for_update=True)
        if not b:
            raise ValueError("Briefing not found")
        if b.status != "published":
            raise ValueError("Only a published briefing can be taken down")
        b = await briefing_repository.update(
            db, db_obj=b, obj_in={"status": "inactive", "updated_by": str(info.context["user"].uuid)}
        )
        return BriefingType.from_model(b)

    @strawberry.mutation
    async def delete_briefing(self, info: strawberry.types.Info, uuid: UUID) -> bool:
        """Soft-delete a draft briefing; published and inactive ones stay. Requires pre_departure.delete."""
        await check_permission(info, Perm.PREDEP_DELETE)
        db = info.context["db"]
        b = await briefing_repository.get_by_uuid_active(db, uuid, for_update=True)
        if not b:
            raise ValueError("Briefing not found")
        if b.status != "draft":
            raise ValueError("Only a draft can be deleted")
        await briefing_repository.soft_delete(db, db_obj=b)
        return True
