import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Query,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBody, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { AuthUser } from "../common/auth.types";
import { CurrentUser } from "../common/current-user.decorator";
import { Permissions } from "../common/permissions.decorator";
import { PermissionsGuard } from "../common/permissions.guard";
import { Roles } from "../common/roles.decorator";
import { RolesGuard } from "../common/roles.guard";
import {
  AdminPricePreviewDto,
  AgentGroupMemberDto,
  PriceCalculatorOptionsDto,
  CreateAgentGroupDto,
  CreateCommercialRuleDto,
  CreateCommercialRuleVersionDto,
  CreateCommercialRuleWithVersionDto,
  CommercialRuleScopeOptionsDto,
  CreateCommercialVersionDto,
  QuoteDto,
  UpdateCommercialVersionDto,
  VendorPromotionPreviewDto,
} from "./commercial.dto";
import { CommercialService } from "./commercial.service";
import { swaggerExamples } from "../common/swagger-examples";

@Controller()
@ApiTags("Commercial")
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class CommercialController {
  constructor(private readonly service: CommercialService) {}
  @Post("vendor/promotions/preview")
  @Roles(UserRole.VENDOR)
  @Permissions("product.edit")
  previewPromotion(@CurrentUser() user: AuthUser, @Body() dto: VendorPromotionPreviewDto) {
    return this.service.previewVendorPromotion(user, dto);
  }
  @Get("rate-plans/:id/commercial")
  @Roles(UserRole.VENDOR)
  @Permissions("commercial.vendor.view")
  get(@CurrentUser() u: AuthUser, @Param("id") id: string) {
    return this.service.getRatePlanCommercial(u, id);
  }
  @Post("rate-plans/:id/commercial/versions")
  @ApiBody({
    description: "Creates a supplier commercial version for a rate plan.",
    schema: {
      type: "object",
      example: swaggerExamples.commercial.vendorVersion,
    },
  })
  @Roles(UserRole.VENDOR)
  @Permissions("commercial.vendor.edit")
  create(
    @CurrentUser() u: AuthUser,
    @Param("id") id: string,
    @Body() dto: CreateCommercialVersionDto,
  ) {
    return this.service.createVersion(u, id, dto);
  }
  @Patch("rate-plan-commercial-versions/:id")
  @ApiBody({
    schema: {
      type: "object",
      example: swaggerExamples.commercial.vendorVersion,
    },
  })
  @Roles(UserRole.VENDOR)
  @Permissions("commercial.vendor.edit")
  update(
    @CurrentUser() u: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateCommercialVersionDto,
  ) {
    return this.service.updateVersion(u, id, dto);
  }
  @Post("rate-plan-commercial-versions/:id/activate")
  @Roles(UserRole.VENDOR)
  @Permissions("commercial.vendor.edit")
  activate(@CurrentUser() u: AuthUser, @Param("id") id: string) {
    return this.service.activateVersion(u, id);
  }
  @Get("admin/commercial-rules")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.rules.view")
  @Header("Cache-Control", "private, no-store")
  rules() {
    return this.service.listRules();
  }
  @Get("admin/commercial-rules/scope-options")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.edit")
  @Header("Cache-Control", "private, no-store")
  ruleScopeOptions(@Query() query: CommercialRuleScopeOptionsDto) {
    return this.service.ruleScopeOptions(query.scope, query.q);
  }
  @Post("admin/commercial-rules")
  @ApiBody({
    schema: { type: "object", example: swaggerExamples.commercial.rule },
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.edit")
  rule(@CurrentUser() u: AuthUser, @Body() dto: CreateCommercialRuleDto) {
    return this.service.createRule(u, dto);
  }
  @Post("admin/commercial-rules/with-initial-version")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.edit")
  ruleWithInitialVersion(@CurrentUser() u: AuthUser, @Body() dto: CreateCommercialRuleWithVersionDto) {
    return this.service.createRuleWithInitialVersion(u, dto);
  }
  @Post("admin/commercial-rules/:id/versions")
  @ApiBody({
    description:
      "The config shape depends on the rule kind. This example is a Voya revenue percentage markup.",
    schema: { type: "object", example: swaggerExamples.commercial.ruleVersion },
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.edit")
  ruleVersion(
    @CurrentUser() u: AuthUser,
    @Param("id") id: string,
    @Body() dto: CreateCommercialRuleVersionDto,
  ) {
    return this.service.createRuleVersion(u, id, dto);
  }
  @Post("admin/commercial-rule-versions/:id/activate")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.edit")
  ruleActivate(@CurrentUser() u: AuthUser, @Param("id") id: string) {
    return this.service.activateRuleVersion(u, id);
  }
  @Post("admin/commercial-rules/:id/archive")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.edit")
  archive(@CurrentUser() u: AuthUser, @Param("id") id: string) {
    return this.service.archiveRule(u, id);
  }
  @Get("admin/agent-groups")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.agent-groups.manage")
  groups() {
    return this.service.listGroups();
  }
  @Post("admin/agent-groups")
  @ApiBody({
    schema: { type: "object", example: swaggerExamples.commercial.agentGroup },
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.agent-groups.manage")
  group(@CurrentUser() u: AuthUser, @Body() dto: CreateAgentGroupDto) {
    return this.service.createGroup(u, dto);
  }
  @Post("admin/agent-groups/:id/members")
  @ApiBody({
    description:
      "Replace the placeholder with an existing travel-agent tenant ID.",
    schema: { type: "object", example: swaggerExamples.commercial.agentMember },
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.agent-groups.manage")
  member(
    @CurrentUser() u: AuthUser,
    @Param("id") id: string,
    @Body() dto: AgentGroupMemberDto,
  ) {
    return this.service.addMember(u, id, dto);
  }
  @Delete("admin/agent-groups/:id/members/:agentTenantId")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.agent-groups.manage")
  remove(
    @CurrentUser() u: AuthUser,
    @Param("id") id: string,
    @Param("agentTenantId") agentTenantId: string,
  ) {
    return this.service.removeMember(u, id, agentTenantId);
  }
  @Get("admin/commercial/commission-boosts")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.internal.view")
  commissionBoosts() { return this.service.commissionBoosts(); }

  @Get("admin/commercial/quote-options")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.quote.internal")
  @Header("Cache-Control", "private, no-store")
  calculatorOptions(@Query() query: PriceCalculatorOptionsDto) {
    return this.service.calculatorOptions(query.q, query.ratePlanId);
  }

  @Post("admin/commercial/price-preview")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.quote.internal")
  @Header("Cache-Control", "private, no-store")
  pricePreview(@Body() dto: AdminPricePreviewDto) {
    return this.service.adminPricePreview(dto);
  }

  @Post("admin/commercial/quote")
  @ApiBody({
    description:
      "Replace ratePlanId with a real rate plan ID from the vendor catalogue.",
    schema: { type: "object", example: swaggerExamples.commercial.quote },
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions("commercial.quote.internal")
  quote(@CurrentUser() u: AuthUser, @Body() dto: QuoteDto) {
    return this.service.quote(u, dto);
  }
}
