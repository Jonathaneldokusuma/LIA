-- Lia Strike client: first-person view, crosshair, hold-to-fire rifle, round HUD.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local UserInputService = game:GetService("UserInputService")
local RunService = game:GetService("RunService")

local player = Players.LocalPlayer
local camera = workspace.CurrentCamera
local Fire = ReplicatedStorage:WaitForChild("Fire") :: RemoteEvent
local Status = ReplicatedStorage:WaitForChild("Status") :: RemoteEvent

player.CameraMode = Enum.CameraMode.LockFirstPerson
UserInputService.MouseIconEnabled = false

-- HUD (no red: red means "enemy")
local gui = Instance.new("ScreenGui")
gui.Name = "LiaStrikeHUD"; gui.ResetOnSpawn = false; gui.IgnoreGuiInset = true
gui.Parent = player:WaitForChild("PlayerGui")

local function bar(size: UDim2, position: UDim2)
	local frame = Instance.new("Frame")
	frame.AnchorPoint = Vector2.new(0.5, 0.5); frame.Size = size; frame.Position = position
	frame.BackgroundColor3 = Color3.fromRGB(120, 255, 170); frame.BorderSizePixel = 0; frame.Parent = gui
	return frame
end
local center = UDim2.fromScale(0.5, 0.5)
bar(UDim2.fromOffset(2, 8), center + UDim2.fromOffset(0, -9))
bar(UDim2.fromOffset(2, 8), center + UDim2.fromOffset(0, 9))
bar(UDim2.fromOffset(8, 2), center + UDim2.fromOffset(-9, 0))
bar(UDim2.fromOffset(8, 2), center + UDim2.fromOffset(9, 0))
local hitMarker = bar(UDim2.fromOffset(14, 14), center)
hitMarker.BackgroundColor3 = Color3.fromRGB(255, 255, 255); hitMarker.Rotation = 45; hitMarker.BackgroundTransparency = 1

local function label(position: UDim2, size: number, align: Enum.TextXAlignment)
	local text = Instance.new("TextLabel")
	text.BackgroundTransparency = 1; text.Position = position; text.Size = UDim2.fromOffset(420, size + 8)
	text.Font = Enum.Font.GothamBold; text.TextSize = size; text.TextColor3 = Color3.fromRGB(240, 240, 240)
	text.TextStrokeTransparency = 0.5; text.TextXAlignment = align; text.Parent = gui
	return text
end
local scoreLabel = label(UDim2.new(0.5, -210, 0, 14), 22, Enum.TextXAlignment.Center)
local banner = label(UDim2.new(0.5, -210, 0.3, 0), 40, Enum.TextXAlignment.Center)
local healthLabel = label(UDim2.new(0, 24, 1, -56), 28, Enum.TextXAlignment.Left)
local ammoLabel = label(UDim2.new(1, -444, 1, -56), 28, Enum.TextXAlignment.Right)

local MAG, RELOAD_TIME, INTERVAL = 30, 2.0, 0.11
local ammo, reloading, lastShot, firing = MAG, false, 0, false

local function showBanner(text: string, seconds: number)
	banner.Text = text
	task.delay(seconds, function() if banner.Text == text then banner.Text = "" end end)
end

Status.OnClientEvent:Connect(function(kind: string, data, score)
	scoreLabel.Text = string.format("ROUND %d   WINS %d  -  LOSSES %d", score.round, score.wins, score.losses)
	if kind == "roundStart" then
		ammo = MAG; showBanner("ROUND " .. score.round .. " - " .. data.bots .. " ENEMIES", 2.5)
	elseif kind == "roundWon" then showBanner("ROUND WON", 3.5)
	elseif kind == "roundLost" then showBanner("ROUND LOST", 3)
	elseif kind == "botDown" and data.left > 0 then showBanner(data.left .. " LEFT", 1.2)
	elseif kind == "hit" then
		hitMarker.BackgroundTransparency = 0.1
		hitMarker.BackgroundColor3 = if data.headshot then Color3.fromRGB(255, 220, 80) else Color3.fromRGB(255, 255, 255)
		task.delay(0.12, function() hitMarker.BackgroundTransparency = 1 end)
	end
end)

local function reload()
	if reloading or ammo == MAG then return end
	reloading = true
	task.wait(RELOAD_TIME)
	ammo, reloading = MAG, false
end

UserInputService.InputBegan:Connect(function(input, processed)
	if processed then return end
	if input.UserInputType == Enum.UserInputType.MouseButton1 then firing = true end
	if input.KeyCode == Enum.KeyCode.R then task.spawn(reload) end
end)
UserInputService.InputEnded:Connect(function(input)
	if input.UserInputType == Enum.UserInputType.MouseButton1 then firing = false end
end)

RunService.RenderStepped:Connect(function()
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	healthLabel.Text = humanoid and ("HP " .. math.max(0, math.floor(humanoid.Health))) or "HP 0"
	ammoLabel.Text = if reloading then "RELOADING" else ammo .. " / " .. MAG
	if firing and not reloading and humanoid and humanoid.Health > 0 and os.clock() - lastShot >= INTERVAL then
		if ammo <= 0 then task.spawn(reload) return end
		lastShot = os.clock()
		ammo -= 1
		Fire:FireServer(camera.CFrame.LookVector)
		-- a little recoil kick, like a real rifle
		camera.CFrame = camera.CFrame * CFrame.Angles(math.rad(0.35), math.rad((math.random() - 0.5) * 0.3), 0)
	end
end)
