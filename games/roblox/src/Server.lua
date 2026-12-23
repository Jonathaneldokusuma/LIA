--!strict
-- Lia Strike: a small tactical shooter. One human (or Lia) vs a squad of red bots.
-- Everything (map, bots, gun) is built here when the place starts, so the .rbxlx stays tiny.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local PathfindingService = game:GetService("PathfindingService")
local Debris = game:GetService("Debris")
local Lighting = game:GetService("Lighting")

local BOTS_PER_ROUND = 5
local BOT_HEALTH = 100
local BODY_DAMAGE, HEAD_DAMAGE = 34, 100
local BOT_DAMAGE, BOT_ACCURACY = 9, 0.28
local FIRE_INTERVAL = 0.11

local Fire = Instance.new("RemoteEvent"); Fire.Name = "Fire"; Fire.Parent = ReplicatedStorage
local Status = Instance.new("RemoteEvent"); Status.Name = "Status"; Status.Parent = ReplicatedStorage

Lighting.ClockTime = 14
Lighting.Brightness = 2
Lighting.GlobalShadows = true

----------------------------------------------------------------------------------------------
-- Map: a compact desert compound with two bomb sites, mid lane and cover. No red anywhere:
-- red is reserved for enemies so they are easy to read (for people and for Lia's eyes).
----------------------------------------------------------------------------------------------
local map = Instance.new("Folder"); map.Name = "Map"; map.Parent = workspace
local SAND = Color3.fromRGB(214, 190, 140)
local WALL = Color3.fromRGB(196, 170, 125)
local STONE = Color3.fromRGB(150, 140, 125)
local CRATE = Color3.fromRGB(150, 110, 60)
local METAL = Color3.fromRGB(90, 105, 120)

local function block(size: Vector3, position: Vector3, color: Color3, material: Enum.Material?, name: string?): Part
	local part = Instance.new("Part")
	part.Anchored = true
	part.Size = size
	part.Position = position
	part.Color = color
	part.Material = material or Enum.Material.Sandstone
	part.Name = name or "Block"
	part.TopSurface = Enum.SurfaceType.Smooth
	part.BottomSurface = Enum.SurfaceType.Smooth
	part.Parent = map
	return part
end

local function wall(x1: number, z1: number, x2: number, z2: number, height: number?)
	local h = height or 18
	local length = math.max(math.abs(x2 - x1), math.abs(z2 - z1)) + 4
	local size = if x1 == x2 then Vector3.new(4, h, length) else Vector3.new(length, h, 4)
	block(size, Vector3.new((x1 + x2) / 2, h / 2, (z1 + z2) / 2), WALL)
end

local function crate(x: number, z: number, size: number?, stack: boolean?)
	local s = size or 6
	block(Vector3.new(s, s, s), Vector3.new(x, s / 2, z), CRATE, Enum.Material.WoodPlanks, "Crate")
	if stack then
		block(Vector3.new(s * 0.8, s * 0.8, s * 0.8), Vector3.new(x, s + s * 0.4, z), CRATE, Enum.Material.WoodPlanks, "Crate")
	end
end

local function siteMarker(letter: string, position: Vector3)
	local pad = block(Vector3.new(30, 0.2, 30), position + Vector3.new(0, 0.1, 0), Color3.fromRGB(60, 120, 200), Enum.Material.SmoothPlastic, "Site" .. letter)
	pad.Transparency = 0.6
	local gui = Instance.new("SurfaceGui"); gui.Face = Enum.NormalId.Top; gui.Parent = pad
	local label = Instance.new("TextLabel")
	label.Size = UDim2.fromScale(1, 1); label.BackgroundTransparency = 1
	label.Text = letter; label.TextScaled = true; label.Font = Enum.Font.GothamBlack
	label.TextColor3 = Color3.fromRGB(240, 240, 255); label.Parent = gui
end

block(Vector3.new(260, 2, 260), Vector3.new(0, -1, 0), SAND, Enum.Material.Sand, "Floor")
wall(-128, -128, 128, -128, 24); wall(-128, 128, 128, 128, 24)
wall(-128, -128, -128, 128, 24); wall(128, -128, 128, 128, 24)
-- mid corridor walls
wall(-22, -70, -22, 30); wall(22, -70, 22, 30)
wall(-22, 50, -22, 90); wall(22, 50, 22, 90)
-- long A / short B dividers
wall(22, -10, 90, -10); wall(-90, -10, -22, -10)
wall(60, 40, 128, 40, 14); wall(-128, 40, -60, 40, 14)
-- low walls to peek over
block(Vector3.new(30, 5, 3), Vector3.new(70, 2.5, 70), STONE, Enum.Material.Slate, "LowWall")
block(Vector3.new(30, 5, 3), Vector3.new(-70, 2.5, 70), STONE, Enum.Material.Slate, "LowWall")
block(Vector3.new(3, 5, 26), Vector3.new(0, 2.5, -95), STONE, Enum.Material.Slate, "LowWall")
-- crates
crate(80, 90, 7, true); crate(95, 60, 6); crate(55, 100, 6)
crate(-80, 90, 7, true); crate(-95, 60, 6); crate(-55, 100, 6)
crate(0, 40, 6); crate(10, -40, 5); crate(-10, -60, 5)
crate(70, -40, 6, true); crate(-70, -40, 6, true); crate(100, -90, 6); crate(-100, -90, 6)
-- containers (metal)
block(Vector3.new(10, 10, 24), Vector3.new(105, 5, 15), METAL, Enum.Material.CorrodedMetal, "Container")
block(Vector3.new(10, 10, 24), Vector3.new(-105, 5, 15), METAL, Enum.Material.CorrodedMetal, "Container")
siteMarker("A", Vector3.new(80, 0, 85))
siteMarker("B", Vector3.new(-80, 0, 85))

local attackerSpawn = Instance.new("SpawnLocation")
attackerSpawn.Anchored = true; attackerSpawn.Size = Vector3.new(16, 1, 16)
attackerSpawn.Position = Vector3.new(0, 0.5, -112); attackerSpawn.Color = Color3.fromRGB(70, 140, 220)
attackerSpawn.Neutral = true; attackerSpawn.Duration = 0; attackerSpawn.Parent = map

local BOT_SPAWNS = {
	Vector3.new(80, 3, 95), Vector3.new(-80, 3, 95), Vector3.new(0, 3, 105),
	Vector3.new(100, 3, 30), Vector3.new(-100, 3, 30), Vector3.new(40, 3, 60), Vector3.new(-40, 3, 60),
}
local PATROL = {
	Vector3.new(80, 3, 80), Vector3.new(-80, 3, 80), Vector3.new(0, 3, 60), Vector3.new(0, 3, 0),
	Vector3.new(60, 3, -30), Vector3.new(-60, 3, -30), Vector3.new(100, 3, -60), Vector3.new(-100, 3, -60),
	Vector3.new(0, 3, -80), Vector3.new(50, 3, 20), Vector3.new(-50, 3, 20),
}

----------------------------------------------------------------------------------------------
-- Round state
----------------------------------------------------------------------------------------------
local botsFolder = Instance.new("Folder"); botsFolder.Name = "Bots"; botsFolder.Parent = workspace
local score = {wins = 0, losses = 0, round = 0}
local roundActive = false
local roundToken = 0

local function broadcast(kind: string, data: {[string]: any}?)
	Status:FireAllClients(kind, data or {}, score)
end

local function characterOf(player: Player): Model?
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if character and humanoid and humanoid.Health > 0 then return character end
	return nil
end

local function tracer(from: Vector3, to: Vector3, color: Color3)
	local distance = (to - from).Magnitude
	local beam = Instance.new("Part")
	beam.Anchored = true; beam.CanCollide = false; beam.CanQuery = false; beam.CanTouch = false
	beam.Material = Enum.Material.Neon; beam.Color = color; beam.Transparency = 0.35
	beam.Size = Vector3.new(0.08, 0.08, distance)
	beam.CFrame = CFrame.lookAt(from, to) * CFrame.new(0, 0, -distance / 2)
	beam.Parent = workspace
	Debris:AddItem(beam, 0.06)
end

----------------------------------------------------------------------------------------------
-- Bots
----------------------------------------------------------------------------------------------
local function paintRed(model: Model)
	for _, part in model:GetDescendants() do
		if part:IsA("BasePart") then
			part.Color = Color3.fromRGB(200, 30, 30)
		elseif part:IsA("Decal") then
			part:Destroy()
		end
	end
	local highlight = Instance.new("Highlight")
	highlight.FillColor = Color3.fromRGB(255, 0, 0)
	highlight.OutlineColor = Color3.fromRGB(255, 40, 40)
	highlight.FillTransparency = 0.25
	highlight.DepthMode = Enum.HighlightDepthMode.Occluded   -- no wallhack: only visible when in sight
	highlight.Parent = model
end

local function canSee(fromPart: BasePart, target: Model, ignore: {Instance}): boolean
	local head = target:FindFirstChild("Head") :: BasePart?
	if not head then return false end
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = ignore
	local result = workspace:Raycast(fromPart.Position, head.Position - fromPart.Position, params)
	return result ~= nil and result.Instance:IsDescendantOf(target)
end

local function runBot(bot: Model, token: number)
	local humanoid = bot:FindFirstChildOfClass("Humanoid") :: Humanoid
	local head = bot:FindFirstChild("Head") :: BasePart
	local root = bot:FindFirstChild("HumanoidRootPart") :: BasePart
	local spotted: {[Model]: number} = {}
	local lastShot = 0
	local goal: Vector3? = nil
	local path = PathfindingService:CreatePath({AgentRadius = 2.5, AgentHeight = 5, AgentCanJump = false})
	local waypoints, waypointIndex = {}, 1

	while roundActive and token == roundToken and humanoid.Health > 0 and bot.Parent do
		local target: Model? = nil
		local nearest = math.huge
		for _, player in Players:GetPlayers() do
			local character = characterOf(player)
			if character and character.PrimaryPart then
				local distance = (character.PrimaryPart.Position - root.Position).Magnitude
				if distance < 160 and distance < nearest and canSee(head, character, {bot, botsFolder}) then
					target, nearest = character, distance
				end
			end
		end

		if target then
			humanoid:MoveTo(root.Position)                       -- stop and aim
			local aimAt = (target:FindFirstChild("Head") :: BasePart).Position
			root.CFrame = CFrame.lookAt(root.Position, Vector3.new(aimAt.X, root.Position.Y, aimAt.Z))
			spotted[target] = spotted[target] or os.clock()
			local reacted = os.clock() - spotted[target] > 0.45     -- human-ish reaction time
			if reacted and os.clock() - lastShot > 0.28 then
				lastShot = os.clock()
				local hit = math.random() < BOT_ACCURACY * math.clamp(60 / nearest, 0.35, 1.4)
				local miss = Vector3.new(math.random() - 0.5, math.random() - 0.5, math.random() - 0.5) * (if hit then 0 else 6)
				tracer(head.Position, aimAt + miss, Color3.fromRGB(255, 200, 120))
				if hit then
					local victim = target:FindFirstChildOfClass("Humanoid")
					if victim then victim:TakeDamage(BOT_DAMAGE) end
				end
			end
		else
			table.clear(spotted)
			if not goal or (root.Position - goal).Magnitude < 6 or waypointIndex > #waypoints then
				goal = PATROL[math.random(#PATROL)]
				local ok = pcall(function() path:ComputeAsync(root.Position, goal :: Vector3) end)
				waypoints = if ok and path.Status == Enum.PathStatus.Success then path:GetWaypoints() else {}
				waypointIndex = 2
			end
			local waypoint = waypoints[waypointIndex]
			if waypoint then
				humanoid:MoveTo(waypoint.Position)
				if (root.Position - waypoint.Position).Magnitude < 4 then waypointIndex += 1 end
			else
				humanoid:MoveTo(goal :: Vector3)
			end
		end
		task.wait(0.12)
	end
end

local function spawnBot(position: Vector3, index: number, token: number)
	local description = Instance.new("HumanoidDescription")
	local bot = Players:CreateHumanoidModelFromDescription(description, Enum.HumanoidRigType.R15)
	bot.Name = "Bot" .. index
	local humanoid = bot:FindFirstChildOfClass("Humanoid") :: Humanoid
	humanoid.MaxHealth = BOT_HEALTH
	humanoid.Health = BOT_HEALTH
	humanoid.WalkSpeed = 13
	humanoid.DisplayDistanceType = Enum.HumanoidDisplayDistanceType.None
	paintRed(bot)
	bot:PivotTo(CFrame.new(position + Vector3.new(math.random(-4, 4), 0, math.random(-4, 4))))
	bot.Parent = botsFolder
	humanoid.Died:Connect(function()
		Debris:AddItem(bot, 2)
		task.defer(function()
			if not roundActive or token ~= roundToken then return end
			local alive = 0
			for _, other in botsFolder:GetChildren() do
				local h = other:FindFirstChildOfClass("Humanoid")
				if h and h.Health > 0 then alive += 1 end
			end
			broadcast("botDown", {left = alive})
			if alive == 0 then
				roundActive = false
				score.wins += 1
				broadcast("roundWon")
				task.wait(4)
				for _, player in Players:GetPlayers() do player:LoadCharacter() end
			end
		end)
	end)
	task.spawn(runBot, bot, token)
end

local function startRound()
	roundToken += 1
	local token = roundToken
	botsFolder:ClearAllChildren()
	score.round += 1
	roundActive = true
	broadcast("roundStart", {bots = BOTS_PER_ROUND})
	for index = 1, BOTS_PER_ROUND do
		spawnBot(BOT_SPAWNS[(index - 1) % #BOT_SPAWNS + 1], index, token)
	end
end

----------------------------------------------------------------------------------------------
-- Player gun: client sends where the camera points; the server traces from the head.
----------------------------------------------------------------------------------------------
local lastFire: {[Player]: number} = {}

Fire.OnServerEvent:Connect(function(player: Player, direction: any)
	local character = characterOf(player)
	if not character or typeof(direction) ~= "Vector3" or direction.Magnitude < 0.5 then return end
	if os.clock() - (lastFire[player] or 0) < FIRE_INTERVAL * 0.8 then return end
	lastFire[player] = os.clock()
	local head = character:FindFirstChild("Head") :: BasePart?
	if not head then return end
	local origin = head.Position
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = {character}
	local result = workspace:Raycast(origin, direction.Unit * 400, params)
	local stop = if result then result.Position else origin + direction.Unit * 400
	tracer(origin + direction.Unit * 2, stop, Color3.fromRGB(255, 240, 150))
	if result then
		local model = result.Instance:FindFirstAncestorOfClass("Model")
		local humanoid = model and model:FindFirstChildOfClass("Humanoid")
		if model and humanoid and model.Parent == botsFolder and humanoid.Health > 0 then
			local headshot = result.Instance.Name == "Head"
			humanoid:TakeDamage(if headshot then HEAD_DAMAGE else BODY_DAMAGE)
			Status:FireClient(player, "hit", {headshot = headshot, kill = humanoid.Health <= 0}, score)
		end
	end
end)

Players.RespawnTime = 3
Players.PlayerAdded:Connect(function(player)
	player.CharacterAdded:Connect(function(character)
		local humanoid = character:WaitForChild("Humanoid") :: Humanoid
		humanoid.Died:Connect(function()
			if roundActive then
				roundActive = false
				score.losses += 1
				broadcast("roundLost")
			end
		end)
		task.wait(1)
		if not roundActive then startRound() end
	end)
end)
