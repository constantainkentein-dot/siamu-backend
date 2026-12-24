import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { ApprovalModule } from '../approval/approval.module.js';
import { HppModule } from '../hpp/hpp.module.js';
import { DemoReplayProvider } from './demo/demo-replay.provider.js';
import { EvaluasiAgentService } from './evaluasi-agent.service.js';
import { EvaluasiController } from './evaluasi.controller.js';
import { EvaluasiService } from './evaluasi.service.js';

@Module({
  imports: [HppModule, ApprovalModule, AgentModule],
  controllers: [EvaluasiController],
  providers: [EvaluasiService, EvaluasiAgentService, DemoReplayProvider],
  exports: [EvaluasiService, EvaluasiAgentService, DemoReplayProvider],
})
export class EvaluasiModule {}
