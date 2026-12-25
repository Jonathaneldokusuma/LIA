// Lia Bridge: lets Lia (a local AI companion) practise Geometry Dash levels.
//
// The mod only reports what happens and replays Lia's own button plan on exact game frames:
//   %LOCALAPPDATA%\LiaBridge\events.txt  <- mod appends: start / death / mode / win / quit
//   %LOCALAPPDATA%\LiaBridge\plan.txt    -> Lia writes: "<seconds> <hold seconds>" per line
// Nothing is sent anywhere else. Don't use runs made with it for leaderboards or verification.
#include <Geode/Geode.hpp>
#include <Geode/modify/GJBaseGameLayer.hpp>
#include <Geode/modify/PlayLayer.hpp>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

using namespace geode::prelude;

namespace {
struct Press { double at; double hold; double y; };   // y < 0: any height

std::filesystem::path folder() {
    char const* base = std::getenv("LOCALAPPDATA");
    auto dir = std::filesystem::path(base ? base : ".") / "LiaBridge";
    std::error_code ignored;
    std::filesystem::create_directories(dir, ignored);
    return dir;
}

void event(std::string const& line) {
    std::ofstream out(folder() / "events.txt", std::ios::app);
    out << line << "\n";
}

std::vector<Press> loadPlan() {
    std::vector<Press> plan;
    std::ifstream in(folder() / "plan.txt");
    std::string line;
    while (std::getline(in, line)) {
        double at = 0, hold = 0, y = -1;
        int n = std::sscanf(line.c_str(), "%lf %lf %lf", &at, &hold, &y);
        if (n >= 2) plan.push_back({at, hold, n >= 3 ? y : -1.0});
    }
    return plan;
}

char const* modeOf(PlayerObject* p) {
    if (!p) return "cube";
    if (p->m_isShip) return "ship";
    if (p->m_isBall) return "ball";
    if (p->m_isBird) return "ufo";
    if (p->m_isDart) return "wave";
    if (p->m_isRobot) return "robot";
    if (p->m_isSpider) return "spider";
    if (p->m_isSwing) return "swing";
    return "cube";
}

// One attempt's state (only one level plays at a time).
double levelTime = 0.0;
std::vector<Press> plan;
size_t next = 0;
double releaseAt = -1.0;
bool holding = false;
bool dead = false;
double highest = 0.0;          // highest point this attempt (did she reach the upper route?)
std::string lastMode;
PlayLayer* current = nullptr;   // the level being played (a new one = a new level opened)
}

void startAttempt(PlayLayer* play) {
    holding = false; dead = false; lastMode.clear(); highest = 0.0;
    plan = loadPlan();
    // Practice mode respawns at a checkpoint: start from there, and skip the presses that
    // belong before it (they'd all fire at once otherwise).
    levelTime = (play && play->m_player1) ? play->m_player1->getPositionX() / 311.58 : 0.0;
    next = 0;
    while (next < plan.size() && plan[next].at < levelTime - 0.001) ++next;
    if (play && play->m_level) {
        auto name = std::string(play->m_level->m_levelName);
        event(fmt::format("start {} {} {:.4f} {}", play->m_level->m_levelID.value(),
                          play->m_isPracticeMode ? 1 : 0, levelTime, name));
    }
}

class $modify(LiaGameLayer, GJBaseGameLayer) {
    // Her presses, checked on every PHYSICS step (240 a second) instead of once per drawn
    // frame (~100 on a slower PC). Per-frame presses could land a frame early or late, so a
    // jump she had learned sometimes failed; per physics step it lands identically every time.
    void runPlan(PlayLayer* play) {
        if (play->m_player1) levelTime = play->m_player1->getPositionX() / 311.58;
        if (holding && levelTime >= releaseAt) {
            this->handleButton(false, 1, true);
            holding = false;
        }
        while (next < plan.size() && levelTime >= plan[next].at) {
            auto const& p = plan[next++];
            double y = play->m_player1 ? play->m_player1->getPositionY() : 0.0;
            // A press learned on another route (a different height here) is not for this one.
            if (p.y >= 0 && std::abs(y - p.y) > 45.0) continue;
            if (holding) this->handleButton(false, 1, true);   // tap again
            this->handleButton(true, 1, true);
            holding = true;
            releaseAt = p.at + p.hold;
            event(fmt::format("press {:.4f} {:.4f} {:.1f}", p.at, p.hold, y));
        }
        if (play->m_player1) highest = std::max(highest, (double)play->m_player1->getPositionY());
    }

    bool mine(PlayLayer* play) {
        return play && static_cast<GJBaseGameLayer*>(play) == this && !dead && !play->m_isPaused;
    }

    void processCommands(float dt, bool isHalfTick, bool isLastTick) {
        auto play = PlayLayer::get();
        if (mine(play)) runPlan(play);
        GJBaseGameLayer::processCommands(dt, isHalfTick, isLastTick);
    }

    void update(float dt) {
        auto play = PlayLayer::get();
        if (play && play != current && static_cast<GJBaseGameLayer*>(play) == this) {
            current = play;
            startAttempt(play);
        }
        if (mine(play)) {
            std::string mode = modeOf(play->m_player1);
            if (mode != lastMode) {
                lastMode = mode;
                event(fmt::format("mode {:.4f} {}", levelTime, mode));
            }
        }
        GJBaseGameLayer::update(dt);
    }
};

class $modify(LiaPlayLayer, PlayLayer) {
    void resetLevel() {
        PlayLayer::resetLevel();
        startAttempt(this);
    }

    void destroyPlayer(PlayerObject* player, GameObject* object) {
        PlayLayer::destroyPlayer(player, object);
        if (object == m_anticheatSpike || dead || !m_player1 || !m_player1->m_isDead) return;
        dead = true;
        if (holding) { this->handleButton(false, 1, true); holding = false; }
        event(fmt::format("death {:.4f} {} {:.2f} {:.1f}", levelTime, modeOf(m_player1), this->getCurrentPercent(), highest));
    }

    void levelComplete() {
        event(fmt::format("win {:.4f}", levelTime));
        PlayLayer::levelComplete();
    }

    void onQuit() {
        event("quit");
        current = nullptr;
        PlayLayer::onQuit();
    }
};
