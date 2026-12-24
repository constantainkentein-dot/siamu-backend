import { Module } from '@nestjs/common';
import { HargaModule } from '../harga/harga.module.js';
import { HppModule } from '../hpp/hpp.module.js';
import { KontenModule } from '../konten/konten.module.js';
import { MenuHarianModule } from '../menu-harian/menu-harian.module.js';
import { PesananModule } from '../pesanan/pesanan.module.js';
import { RestockModule } from '../restock/restock.module.js';
import { StokModule } from '../stok/stok.module.js';
import { AgentController } from './agent.controller.js';
import { AgentService } from './agent.service.js';
import { MenuImageService } from './creative/menu-image.service.js';
import { RecipeCreativeService } from './creative/recipe-creative.service.js';
import { AgentMemoryService } from './memory/agent-memory.service.js';
import { CostGuardService } from './policies/cost-guard.service.js';
import { PolicyEngineService } from './policies/policy-engine.service.js';
import { RunEventService } from './run-event.service.js';
import { RunEventsController } from './run-events.controller.js';
import { MenuValidator } from './validators/menu.validator.js';
import { NumberValidator } from './validators/number.validator.js';

@Module({
  imports: [
    StokModule,
    HppModule,
    MenuHarianModule,
    RestockModule,
    PesananModule,
    HargaModule,
    KontenModule,
  ],
  controllers: [AgentController, RunEventsController],
  providers: [
    AgentService,
    AgentMemoryService,
    RecipeCreativeService,
    MenuImageService,
    CostGuardService,
    PolicyEngineService,
    RunEventService,
    MenuValidator,
    NumberValidator,
  ],
  exports: [
    AgentService,
    AgentMemoryService,
    RecipeCreativeService,
    MenuImageService,
    CostGuardService,
    PolicyEngineService,
    RunEventService,
    MenuValidator,
    NumberValidator,
  ],
})
export class AgentModule {}
