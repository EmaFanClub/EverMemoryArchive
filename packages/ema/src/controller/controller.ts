import type { Server } from "../server";
import { ActorController } from "./actor_controller";
import { ChannelController } from "./channel_controller";
import { ChatController } from "./chat_controller";
import { RuntimeController } from "./runtime_controller";
import { LifeController } from "./life_controller";
import { ScheduleController } from "./schedule_controller";
import { SettingsController } from "./settings_controller";
import { SetupController } from "./setup_controller";
import { TokenUsageController } from "./token_usage_controller";

export class EmaController {
  readonly setup: SetupController;
  readonly actor: ActorController;
  readonly runtime: RuntimeController;
  readonly settings: SettingsController;
  readonly chat: ChatController;
  readonly channel: ChannelController;
  readonly schedule: ScheduleController;
  readonly tokenUsage: TokenUsageController;
  readonly life: LifeController;

  constructor(server: Server) {
    this.setup = new SetupController(server);
    this.actor = new ActorController(server);
    this.runtime = new RuntimeController(server);
    this.settings = new SettingsController(server);
    this.chat = new ChatController(server);
    this.channel = new ChannelController(server);
    this.schedule = new ScheduleController(server);
    this.tokenUsage = new TokenUsageController(server);
    this.life = new LifeController(server);
  }
}
