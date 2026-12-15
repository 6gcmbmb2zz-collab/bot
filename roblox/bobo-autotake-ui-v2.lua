--[[ Bobo Auto-Take — UI redesign + rare filter + base registration + BaseTP by cc
     Original farm script: github.com/yusufxbenxs/DontstealtheboboAUTOTAKE (Main.lua)
     Changes from upstream: rare-only filter (Mythic / God / Secret / Limited),
     plot selection replaced by base registration (nearest plot auto-detected),
     and the BaseTP mini panel merged in (shares the same registered base).
     Interface fully rebuilt. Re-execute this file to restart.
--]]
-- Settings & Services Setup
local getService = function(service)
    return (cloneref and cloneref(game:GetService(service))) or game:GetService(service)
end

local Players = getService("Players")
local Workspace = getService("Workspace")
local UserInputService = getService("UserInputService")
local VirtualInputManager = getService("VirtualInputManager")
local TweenService = getService("TweenService")
local CoreGui = getService("CoreGui")

local localPlayer = Players.LocalPlayer

-- Global States
_G.SelectedPlayer = "Auto"
_G.SelectedLabubu = "Any (Random)"
-- _G.BaseCFrame is intentionally NOT reset here: the registered base
-- position survives re-executing the script within the same session.
_G.AutoTakeRunning = false
_G.KeepLabubus = false
_G.SafeMode = true
_G.SellCooldown = 50
_G.TweenSpeed = 350 -- Studs per second
_G.InteractionMethod = "Auto" -- Modes: "Auto", "Hold E/Q", "Touch"
_G.RareOnly = true -- When true, "Any (Random)" targets only Mythic / God / Secret / Limited

if _G.AutoTakeThread then
    task.cancel(_G.AutoTakeThread)
    _G.AutoTakeThread = nil
end

local labubuQueue = {}
local baseSlots = {}

-- Resolve actual Player Instance based on selection
local function getTargetPlayer()
    if _G.SelectedPlayer == "Auto" then
        return localPlayer
    else
        for _, plr in ipairs(Players:GetPlayers()) do
            local fullName = plr.DisplayName .. " (@" .. plr.Name .. ")"
            if fullName == _G.SelectedPlayer or plr.Name == _G.SelectedPlayer then
                return plr
            end
        end
    end
    return localPlayer
end

-- Teleport / Movement Handler (Tween vs Instant)
local function safeTeleport(targetCFrame)
    local targetPlr = getTargetPlayer()
    if not targetPlr or not targetPlr.Character then return end
    
    local hrp = targetPlr.Character:FindFirstChild("HumanoidRootPart")
    if not hrp then return end

    if _G.SafeMode then
        local distance = (hrp.Position - targetCFrame.Position).Magnitude
        if distance < 1 then return end

        local travelTime = math.clamp(distance / _G.TweenSpeed, 0.05, 1.2)
        local tweenInfo = TweenInfo.new(
            travelTime,
            Enum.EasingStyle.Linear,
            Enum.EasingDirection.Out
        )

        local tween = TweenService:Create(hrp, tweenInfo, {CFrame = targetCFrame})
        tween:Play()
        tween.Completed:Wait()
    else
        hrp.CFrame = targetCFrame
    end
end

-- Proximity Prompt Executor
local function executePromptFully(prompt)
    if not prompt or not prompt:IsA("ProximityPrompt") then return end
    
    prompt.Enabled = true
    
    local parentPart = prompt.Parent
    if parentPart then
        local cf = parentPart:IsA("BasePart") and parentPart.CFrame or (parentPart:IsA("Attachment") and parentPart.WorldCFrame)
        if cf then
            safeTeleport(cf)
        end
    end
    task.wait(0.1)

    local duration = (prompt.HoldDuration > 0 and prompt.HoldDuration) or 0.1
    local mode = _G.InteractionMethod

    if mode == "Hold E/Q" then
        local key = (prompt.KeyboardKeyCode ~= Enum.KeyCode.Unknown) and prompt.KeyboardKeyCode or Enum.KeyCode.E
        VirtualInputManager:SendKeyEvent(true, key, false, game)
        prompt:InputHoldBegin()
        task.wait(duration + 0.1)
        prompt:InputHoldEnd()
        VirtualInputManager:SendKeyEvent(false, key, false, game)
    elseif mode == "Touch" then
        local viewportSize = Workspace.CurrentCamera and Workspace.CurrentCamera.ViewportSize or Vector2.new(800, 600)
        local centerPos = Vector2.new(viewportSize.X / 2, viewportSize.Y / 2)
        
        VirtualInputManager:SendTouchPadEvent(centerPos.X, centerPos.Y, 0, Enum.UserInputState.Begin)
        prompt:InputHoldBegin()
        task.wait(duration + 0.1)
        prompt:InputHoldEnd()
        VirtualInputManager:SendTouchPadEvent(centerPos.X, centerPos.Y, 0, Enum.UserInputState.End)
    else
        -- Auto / Direct Fire Method
        if fireproximityprompt then
            fireproximityprompt(prompt)
            task.wait(duration + 0.1)
        else
            prompt:InputHoldBegin()
            task.wait(duration + 0.1)
            prompt:InputHoldEnd()
        end
    end
end

-- Get Target Plot Folder: the plot nearest to the registered base
-- position (replaces manual plot selection)
local function getTargetPlotFolder()
    if not _G.BaseCFrame then return nil end
    local plotsFolder = Workspace:WaitForChild("Map", 5):WaitForChild("Plots", 5)
    if not plotsFolder then return nil end

    local basePos = _G.BaseCFrame.Position
    local bestPlot, bestDist = nil, math.huge

    for _, plotFolder in ipairs(plotsFolder:GetChildren()) do
        local slotsFolder = plotFolder:FindFirstChild("Slots")
        if slotsFolder then
            for _, slotFolder in ipairs(slotsFolder:GetChildren()) do
                local targetPart = (slotFolder:FindFirstChild("Pedestal") and slotFolder.Pedestal:FindFirstChild("Top")) or slotFolder:FindFirstChild("PromptAttachment")
                if targetPart then
                    local p = targetPart:IsA("Attachment") and targetPart.WorldPosition or targetPart.Position
                    local d = (p - basePos).Magnitude
                    if d < bestDist then
                        bestDist = d
                        bestPlot = plotFolder
                    end
                end
            end
        end
    end

    return bestPlot
end

-- Rarity detection (added for the rare-only filter):
-- NPC names are numeric IDs, so the tier is read from the NPC's
-- name-tag text, attributes, and String/Number values inside it.
local TARGET_TIERS = {
    {name = "神話級", keys = {"mythic", "神話"}},
    {name = "秘密", keys = {"secret", "秘密", "シークレット"}},
    {name = "限定", keys = {"limited", "限定", "リミテッド"}},
    {name = "神", keys = {"god", "ゴッド"}},
}

local function getNpcTier(npc)
    local texts = {}
    local ok, attrs = pcall(function() return npc:GetAttributes() end)
    if ok and attrs then
        for k, v in pairs(attrs) do
            table.insert(texts, tostring(k) .. "=" .. tostring(v))
        end
    end
    for _, d in ipairs(npc:GetDescendants()) do
        if d:IsA("TextLabel") and d.Text ~= "" then
            table.insert(texts, (d.Text:gsub("<[^>]*>", "")))
        elseif d:IsA("StringValue") or d:IsA("IntValue") or d:IsA("NumberValue") then
            table.insert(texts, d.Name .. "=" .. tostring(d.Value))
        end
    end
    local hay = string.lower(table.concat(texts, " | "))
    for _, tier in ipairs(TARGET_TIERS) do
        for _, key in ipairs(tier.keys) do
            if string.find(hay, string.lower(key), 1, true) then
                return tier.name
            end
        end
    end
    if string.find(hay, "神", 1, true) then
        return "神"
    end
    return nil
end

-- Initialize Queue & Target Base Slots
local function initializeQueue()
    table.clear(labubuQueue)
    table.clear(baseSlots)

    local npcFolder = Workspace:WaitForChild("Map", 5):WaitForChild("Zones", 5):WaitForChild("Field", 5):WaitForChild("NPC", 5)
    if npcFolder then
        for _, npc in ipairs(npcFolder:GetChildren()) do
            if _G.SelectedLabubu == "Any (Random)" then
                if not _G.RareOnly or getNpcTier(npc) ~= nil then
                    table.insert(labubuQueue, npc)
                end
            elseif npc.Name == _G.SelectedLabubu then
                table.insert(labubuQueue, npc)
            end
        end
    end

    local targetPlot = getTargetPlotFolder()
    if targetPlot and targetPlot:FindFirstChild("Slots") then
        local foundSlots = {}

        for _, slotFolder in ipairs(targetPlot.Slots:GetChildren()) do
            local slotNumber = tonumber(slotFolder.Name)
            if slotNumber then
                local promptAttachment = slotFolder:FindFirstChild("PromptAttachment")
                local placePrompt = promptAttachment and promptAttachment:FindFirstChild("SlotPlace")
                local sellPrompt = promptAttachment and promptAttachment:FindFirstChild("SlotSell")

                local targetPart = slotFolder:FindFirstChild("Pedestal") and slotFolder.Pedestal:FindFirstChild("Top") or promptAttachment

                if targetPart then
                    table.insert(foundSlots, {
                        index = slotNumber,
                        part = targetPart,
                        placePrompt = placePrompt,
                        sellPrompt = sellPrompt
                    })
                end
            end
        end

        table.sort(foundSlots, function(a, b) return a.index < b.index end)

        for _, slotData in ipairs(foundSlots) do
            table.insert(baseSlots, slotData)
        end
    end
end

-- Interruptible Wait Helper
local function interruptibleWait(seconds)
    local elapsed = 0
    while elapsed < seconds and _G.AutoTakeRunning do
        task.wait(0.1)
        elapsed = elapsed + 0.1
    end
    return _G.AutoTakeRunning
end

-- Auto-Take Core Engine Loop
local function startAutoTake()
    if _G.AutoTakeRunning then return end
    _G.AutoTakeRunning = true

    _G.AutoTakeThread = task.spawn(function()
        while _G.AutoTakeRunning do
            initializeQueue()

            if #labubuQueue == 0 or #baseSlots == 0 then
                warn("[Auto-Take] Waiting for NPCs or slots matching target...")
                if not interruptibleWait(2) then break end
                continue
            end

            local slotIndex = 1

            while _G.AutoTakeRunning and #labubuQueue > 0 and slotIndex <= #baseSlots do
                local currentNpc = table.remove(labubuQueue, 1)
                local pickupPrompt = currentNpc:FindFirstChild("Prompts") and currentNpc.Prompts:FindFirstChild("Pickup")

                if currentNpc and pickupPrompt then
                    safeTeleport(currentNpc:GetPivot())
                    if not interruptibleWait(0.1) then break end

                    executePromptFully(pickupPrompt)
                    if not interruptibleWait(0.2) then break end

                    local slotData = baseSlots[slotIndex]
                    if slotData and slotData.part then
                        safeTeleport(slotData.part.CFrame + Vector3.new(0, 2, 0))
                        if not interruptibleWait(0.2) then break end

                        if slotData.placePrompt then
                            executePromptFully(slotData.placePrompt)
                        end
                    end

                    slotIndex = slotIndex + 1
                    if not interruptibleWait(0.3) then break end
                end
            end

            if _G.AutoTakeRunning then
                if _G.KeepLabubus then
                    print("[Auto-Take] Base full! 'Keep Labubus' enabled. Stopping loop.")
                    _G.AutoTakeRunning = false
                    break
                else
                    print("[Auto-Take] Base full! Waiting " .. tostring(_G.SellCooldown) .. "s to sell...")
                    if interruptibleWait(_G.SellCooldown) then
                        print("[Auto-Take] Firing SlotSell prompts...")
                        for _, slot in ipairs(baseSlots) do
                            if slot.sellPrompt then
                                executePromptFully(slot.sellPrompt)
                            end
                        end
                        interruptibleWait(2)
                    end
                end
            end
        end
    end)
end

local function stopAutoTake()
    _G.AutoTakeRunning = false
    if _G.AutoTakeThread then
        task.cancel(_G.AutoTakeThread)
        _G.AutoTakeThread = nil
        print("[Auto-Take] Loop stopped.")
    end
end

-- ============================================================
-- Interface (redesigned UI by cc: lavender theme, touch friendly,
-- toggle switches, toasts, press animations. Logic above is the
-- original author's, unchanged.)
-- ============================================================
local guiParent = (gethui and gethui()) or CoreGui or localPlayer:WaitForChild("PlayerGui")
if guiParent:FindFirstChild("AutoTakeGUI") then
    guiParent.AutoTakeGUI:Destroy()
end

local screenGui = Instance.new("ScreenGui")
screenGui.Name = "AutoTakeGUI"
screenGui.ResetOnSpawn = false
screenGui.DisplayOrder = 10
screenGui.Parent = guiParent

-- Palette (user's purple theme, flat colors)
local C_BG = Color3.fromHex("F6F4FF")
local C_SURFACE = Color3.fromHex("BAB6D7")
local C_ACCENT = Color3.fromHex("8F8CC3")
local C_DEEP = Color3.fromHex("7B6DC5")
local C_TEXT = Color3.fromHex("3E3A5E")
local C_MUTED = Color3.fromHex("685D99")
local C_WHITE = Color3.fromRGB(255, 255, 255)

local function addCorner(obj, r)
    local c = Instance.new("UICorner")
    c.CornerRadius = UDim.new(0, r)
    c.Parent = obj
    return c
end

local function addCircle(obj)
    local c = Instance.new("UICorner")
    c.CornerRadius = UDim.new(1, 0)
    c.Parent = obj
    return c
end

local function addStroke(obj, color, thickness)
    local s = Instance.new("UIStroke")
    s.Color = color
    s.Thickness = thickness or 1
    s.Parent = obj
    return s
end

-- Button-press micro-interaction: target sinks to 95% while pressed
local function addPress(btn, target)
    target = target or btn
    local scale = Instance.new("UIScale")
    scale.Parent = target
    btn.MouseButton1Down:Connect(function()
        TweenService:Create(scale, TweenInfo.new(0.08, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {Scale = 0.95}):Play()
    end)
    local function release()
        TweenService:Create(scale, TweenInfo.new(0.14, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {Scale = 1}):Play()
    end
    btn.MouseButton1Up:Connect(release)
    btn.MouseLeave:Connect(release)
end

-- Toast notification
local toastFrame = Instance.new("Frame")
toastFrame.Size = UDim2.new(0, 288, 0, 38)
toastFrame.Position = UDim2.new(0.5, -144, 1, 24)
toastFrame.BackgroundColor3 = C_TEXT
toastFrame.BorderSizePixel = 0
toastFrame.ZIndex = 200
toastFrame.Parent = screenGui
addCorner(toastFrame, 19)

local toastLabel = Instance.new("TextLabel")
toastLabel.Size = UDim2.new(1, -20, 1, 0)
toastLabel.Position = UDim2.new(0, 10, 0, 0)
toastLabel.BackgroundTransparency = 1
toastLabel.Text = ""
toastLabel.TextColor3 = C_WHITE
toastLabel.TextSize = 13
toastLabel.Font = Enum.Font.GothamBold
toastLabel.ZIndex = 201
toastLabel.Parent = toastFrame

local toastToken = 0
local function showToast(msg)
    toastToken = toastToken + 1
    local myToken = toastToken
    toastLabel.Text = msg
    TweenService:Create(toastFrame, TweenInfo.new(0.25, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {Position = UDim2.new(0.5, -144, 1, -58)}):Play()
    task.spawn(function()
        task.wait(1.9)
        if toastToken == myToken and screenGui.Parent then
            TweenService:Create(toastFrame, TweenInfo.new(0.25, Enum.EasingStyle.Quad, Enum.EasingDirection.In), {Position = UDim2.new(0.5, -144, 1, 24)}):Play()
        end
    end)
end

-- Floating reopen button (shown while minimized)
local miniBtn = Instance.new("TextButton")
miniBtn.Size = UDim2.new(0, 68, 0, 42)
miniBtn.Position = UDim2.new(0.02, 0, 0.08, 0)
miniBtn.BackgroundColor3 = C_DEEP
miniBtn.Text = "開く"
miniBtn.TextColor3 = C_WHITE
miniBtn.TextSize = 14
miniBtn.Font = Enum.Font.GothamBold
miniBtn.BorderSizePixel = 0
miniBtn.Visible = false
miniBtn.Active = true
miniBtn.ZIndex = 10
miniBtn.Parent = screenGui
addCorner(miniBtn, 21)
addPress(miniBtn)

-- Main window
local mainFrame = Instance.new("Frame")
mainFrame.Size = UDim2.new(0, 296, 0, 546)
mainFrame.Position = UDim2.new(0.02, 0, 0.08, 0)
mainFrame.BackgroundColor3 = C_BG
mainFrame.BorderSizePixel = 0
mainFrame.Active = true
mainFrame.ZIndex = 10
mainFrame.Parent = screenGui
addCorner(mainFrame, 14)
addStroke(mainFrame, C_SURFACE, 1.5)

local mainScale = Instance.new("UIScale")
mainScale.Scale = 0.92
mainScale.Parent = mainFrame
TweenService:Create(mainScale, TweenInfo.new(0.22, Enum.EasingStyle.Back, Enum.EasingDirection.Out), {Scale = 1}):Play()

-- Header
local header = Instance.new("Frame")
header.Size = UDim2.new(1, 0, 0, 44)
header.BackgroundTransparency = 1
header.ZIndex = 11
header.Parent = mainFrame

local statusDot = Instance.new("Frame")
statusDot.AnchorPoint = Vector2.new(0.5, 0.5)
statusDot.Size = UDim2.new(0, 10, 0, 10)
statusDot.Position = UDim2.new(0, 20, 0, 22)
statusDot.BackgroundColor3 = C_SURFACE
statusDot.BorderSizePixel = 0
statusDot.ZIndex = 12
statusDot.Parent = header
addCircle(statusDot)

local titleLabel = Instance.new("TextLabel")
titleLabel.Size = UDim2.new(1, -116, 0, 44)
titleLabel.Position = UDim2.new(0, 34, 0, 0)
titleLabel.BackgroundTransparency = 1
titleLabel.Text = "Bobo Auto-Take"
titleLabel.TextColor3 = C_TEXT
titleLabel.TextSize = 15
titleLabel.Font = Enum.Font.GothamBold
titleLabel.TextXAlignment = Enum.TextXAlignment.Left
titleLabel.ZIndex = 12
titleLabel.Parent = header

local function headerButton(xOffset, text)
    local b = Instance.new("TextButton")
    b.Size = UDim2.new(0, 32, 0, 32)
    b.Position = UDim2.new(1, xOffset, 0, 6)
    b.BackgroundColor3 = C_SURFACE
    b.Text = text
    b.TextColor3 = C_TEXT
    b.TextSize = 15
    b.Font = Enum.Font.GothamBold
    b.BorderSizePixel = 0
    b.ZIndex = 12
    b.Parent = header
    addCircle(b)
    addPress(b)
    return b
end

local minimizeButton = headerButton(-80, "-")
local closeButton = headerButton(-42, "X")

-- Card factory
local function makeCard(y, h)
    local f = Instance.new("Frame")
    f.Size = UDim2.new(1, -24, 0, h)
    f.Position = UDim2.new(0, 12, 0, y)
    f.BackgroundColor3 = C_WHITE
    f.BorderSizePixel = 0
    f.ZIndex = 11
    f.Parent = mainFrame
    addCorner(f, 10)
    addStroke(f, C_SURFACE, 1)
    return f
end

local function makeCaption(parent, text)
    local cap = Instance.new("TextLabel")
    cap.Size = UDim2.new(1, -44, 0, 14)
    cap.Position = UDim2.new(0, 10, 0, 4)
    cap.BackgroundTransparency = 1
    cap.Text = text
    cap.TextColor3 = C_MUTED
    cap.TextSize = 10
    cap.Font = Enum.Font.GothamBold
    cap.TextXAlignment = Enum.TextXAlignment.Left
    cap.ZIndex = 12
    cap.Parent = parent
    return cap
end

local function makeValue(parent)
    local val = Instance.new("TextLabel")
    val.Size = UDim2.new(1, -44, 0, 20)
    val.Position = UDim2.new(0, 10, 0, 20)
    val.BackgroundTransparency = 1
    val.Text = ""
    val.TextColor3 = C_TEXT
    val.TextSize = 13
    val.Font = Enum.Font.GothamBold
    val.TextXAlignment = Enum.TextXAlignment.Left
    val.TextTruncate = Enum.TextTruncate.AtEnd
    val.ZIndex = 12
    val.Parent = parent
    return val
end

-- Dropdown factory (only one panel open at a time)
local openPanel = nil

local function buildOptions(dd, entries, currentValue, onPick)
    for _, child in ipairs(dd.panel:GetChildren()) do
        if child:IsA("TextButton") then child:Destroy() end
    end
    for _, entry in ipairs(entries) do
        local selected = (entry.value == currentValue)
        local ob = Instance.new("TextButton")
        ob.Size = UDim2.new(1, 0, 0, 36)
        ob.BackgroundColor3 = selected and C_ACCENT or C_WHITE
        ob.Text = entry.label
        ob.TextColor3 = selected and C_WHITE or C_TEXT
        ob.TextSize = 13
        ob.Font = Enum.Font.GothamBold
        ob.BorderSizePixel = 0
        ob.TextTruncate = Enum.TextTruncate.AtEnd
        ob.ZIndex = 61
        ob.Parent = dd.panel
        addCorner(ob, 8)
        addPress(ob)
        ob.MouseButton1Click:Connect(function()
            onPick(entry)
            dd.panel.Visible = false
            if openPanel == dd.panel then openPanel = nil end
        end)
    end
end

local function createDropdown(y, caption)
    local card = makeCard(y, 46)
    makeCaption(card, caption)
    local val = makeValue(card)

    local chev = Instance.new("TextLabel")
    chev.Size = UDim2.new(0, 24, 0, 46)
    chev.Position = UDim2.new(1, -28, 0, 0)
    chev.BackgroundTransparency = 1
    chev.Text = "▼"
    chev.TextColor3 = C_ACCENT
    chev.TextSize = 12
    chev.Font = Enum.Font.GothamBold
    chev.ZIndex = 12
    chev.Parent = card

    local btn = Instance.new("TextButton")
    btn.Size = UDim2.new(1, 0, 1, 0)
    btn.BackgroundTransparency = 1
    btn.Text = ""
    btn.ZIndex = 13
    btn.Parent = card
    addPress(btn, card)

    local panel = Instance.new("ScrollingFrame")
    panel.Size = UDim2.new(1, -24, 0, 152)
    panel.Position = UDim2.new(0, 12, 0, y + 50)
    panel.BackgroundColor3 = C_WHITE
    panel.BorderSizePixel = 0
    panel.Visible = false
    panel.ZIndex = 60
    panel.CanvasSize = UDim2.new(0, 0, 0, 0)
    panel.AutomaticCanvasSize = Enum.AutomaticSize.Y
    panel.ScrollBarThickness = 3
    panel.ScrollBarImageColor3 = C_ACCENT
    panel.Parent = mainFrame
    addCorner(panel, 10)
    addStroke(panel, C_ACCENT, 1.5)

    local layout = Instance.new("UIListLayout")
    layout.Padding = UDim.new(0, 2)
    layout.Parent = panel

    local pad = Instance.new("UIPadding")
    pad.PaddingTop = UDim.new(0, 4)
    pad.PaddingBottom = UDim.new(0, 4)
    pad.PaddingLeft = UDim.new(0, 4)
    pad.PaddingRight = UDim.new(0, 4)
    pad.Parent = panel

    local dd = { panel = panel, value = val, populate = nil }

    btn.MouseButton1Click:Connect(function()
        if openPanel == panel then
            panel.Visible = false
            openPanel = nil
        else
            if openPanel then openPanel.Visible = false end
            if dd.populate then dd.populate() end
            panel.Visible = true
            openPanel = panel
        end
    end)

    return dd
end

-- Player dropdown
local playerDD = createDropdown(50, "プレイヤー")
playerDD.value.Text = _G.SelectedPlayer
playerDD.populate = function()
    local entries = {{value = "Auto", label = "Auto"}}
    local names = {}
    for _, plr in ipairs(Players:GetPlayers()) do
        table.insert(names, plr.DisplayName .. " (@" .. plr.Name .. ")")
    end
    table.sort(names)
    for _, n in ipairs(names) do table.insert(entries, {value = n, label = n}) end
    buildOptions(playerDD, entries, _G.SelectedPlayer, function(picked)
        _G.SelectedPlayer = picked.value
        playerDD.value.Text = picked.label
    end)
end

-- Base registration card (replaces the Plot dropdown, BaseTP-style)
local baseCard = makeCard(102, 46)
makeCaption(baseCard, "基地（戻る場所）")
local baseVal = makeValue(baseCard)
baseVal.Size = UDim2.new(1, -140, 0, 20)
baseVal.Text = _G.BaseCFrame and "登録済み" or "未登録"

local function baseSmallButton(xOffset, text, color, textColor)
    local b = Instance.new("TextButton")
    b.Size = UDim2.new(0, 54, 0, 30)
    b.Position = UDim2.new(1, xOffset, 0, 8)
    b.BackgroundColor3 = color
    b.Text = text
    b.TextColor3 = textColor
    b.TextSize = 12
    b.Font = Enum.Font.GothamBold
    b.BorderSizePixel = 0
    b.ZIndex = 12
    b.Parent = baseCard
    addCorner(b, 8)
    addPress(b)
    return b
end

local backBtn = baseSmallButton(-122, "戻る", C_SURFACE, C_TEXT)
local regBtn = baseSmallButton(-62, "登録", C_DEEP, C_WHITE)

regBtn.MouseButton1Click:Connect(function()
    local targetPlr = getTargetPlayer()
    local hrp = targetPlr and targetPlr.Character and targetPlr.Character:FindFirstChild("HumanoidRootPart")
    if hrp then
        _G.BaseCFrame = hrp.CFrame
        baseVal.Text = "登録済み"
        showToast("基地を登録したよ")
    else
        showToast("キャラクターが見つからなかった")
    end
end)

backBtn.MouseButton1Click:Connect(function()
    if _G.BaseCFrame then
        safeTeleport(_G.BaseCFrame + Vector3.new(0, 3, 0))
    else
        showToast("先に基地を登録してね")
    end
end)

-- Labubu dropdown
-- NPC names in this game are raw numeric IDs, so resolve a readable
-- label from the NPC's in-game name tag (BillboardGui) or attributes.
local function getNpcLabel(npc)
    local base = nil
    for _, d in ipairs(npc:GetDescendants()) do
        if d:IsA("BillboardGui") then
            for _, t in ipairs(d:GetDescendants()) do
                if t:IsA("TextLabel") and t.Text ~= "" then
                    base = (t.Text:gsub("<[^>]*>", ""))
                    break
                end
            end
        end
        if base then break end
    end
    if not base then
        local ok, attrs = pcall(function() return npc:GetAttributes() end)
        if ok and attrs then
            local parts = {}
            for _, key in ipairs({"Rarity", "Tier", "Value", "Price", "Cost"}) do
                if attrs[key] ~= nil then
                    table.insert(parts, key .. ": " .. tostring(attrs[key]))
                end
            end
            if #parts > 0 then
                base = "ID " .. npc.Name .. "（" .. table.concat(parts, ", ") .. "）"
            end
        end
    end
    if not base then base = "ID " .. npc.Name end
    local tier = getNpcTier(npc)
    if tier then
        return "【" .. tier .. "】" .. base
    end
    return base
end

local labubuDD = createDropdown(154, "ねらう Labubu")
labubuDD.value.Text = _G.SelectedLabubu
labubuDD.populate = function()
    local entries = {{value = "Any (Random)", label = "Any (Random)"}}
    local seen = {["Any (Random)"] = true}
    local npcFolder = Workspace:FindFirstChild("Map") and Workspace.Map:FindFirstChild("Zones") and Workspace.Map.Zones:FindFirstChild("Field") and Workspace.Map.Zones.Field:FindFirstChild("NPC")
    if npcFolder then
        for _, npc in ipairs(npcFolder:GetChildren()) do
            if not seen[npc.Name] then
                seen[npc.Name] = true
                table.insert(entries, {value = npc.Name, label = getNpcLabel(npc)})
            end
        end
    end
    buildOptions(labubuDD, entries, _G.SelectedLabubu, function(picked)
        _G.SelectedLabubu = picked.value
        labubuDD.value.Text = picked.label
    end)
end

-- Sell cooldown card (with - / + steppers)
local cdCard = makeCard(206, 46)
makeCaption(cdCard, "売却までの待ち時間")

local cdUnit = Instance.new("TextLabel")
cdUnit.Size = UDim2.new(0, 16, 0, 20)
cdUnit.Position = UDim2.new(1, -34, 0, 20)
cdUnit.BackgroundTransparency = 1
cdUnit.Text = "秒"
cdUnit.TextColor3 = C_MUTED
cdUnit.TextSize = 11
cdUnit.Font = Enum.Font.GothamBold
cdUnit.ZIndex = 12
cdUnit.Parent = cdCard

local cdBox = Instance.new("TextBox")
cdBox.Size = UDim2.new(0, 52, 0, 30)
cdBox.Position = UDim2.new(1, -90, 0, 9)
cdBox.BackgroundColor3 = C_BG
cdBox.Text = tostring(_G.SellCooldown)
cdBox.TextColor3 = C_TEXT
cdBox.TextSize = 14
cdBox.Font = Enum.Font.GothamBold
cdBox.ClearTextOnFocus = false
cdBox.BorderSizePixel = 0
cdBox.ZIndex = 12
cdBox.Parent = cdCard
addCorner(cdBox, 8)
addStroke(cdBox, C_SURFACE, 1)

cdBox.FocusLost:Connect(function()
    local num = tonumber(cdBox.Text)
    if num and num >= 0 then
        _G.SellCooldown = num
        cdBox.Text = tostring(num)
    else
        cdBox.Text = tostring(_G.SellCooldown)
    end
end)

local function stepper(xOffset, text)
    local b = Instance.new("TextButton")
    b.Size = UDim2.new(0, 30, 0, 30)
    b.Position = UDim2.new(1, xOffset, 0, 8)
    b.BackgroundColor3 = C_SURFACE
    b.Text = text
    b.TextColor3 = C_TEXT
    b.TextSize = 15
    b.Font = Enum.Font.GothamBold
    b.BorderSizePixel = 0
    b.ZIndex = 12
    b.Parent = cdCard
    addCircle(b)
    addPress(b)
    return b
end

local cdMinus = stepper(-162, "-")
local cdPlus = stepper(-126, "+")

local function stepCooldown(delta)
    local v = math.max(0, _G.SellCooldown + delta)
    _G.SellCooldown = v
    cdBox.Text = tostring(v)
end
cdMinus.MouseButton1Click:Connect(function() stepCooldown(-5) end)
cdPlus.MouseButton1Click:Connect(function() stepCooldown(5) end)

-- Interaction mode card (tap to cycle)
local modeCard = makeCard(258, 46)
makeCaption(modeCard, "操作モード")
local modeVal = makeValue(modeCard)

local modeBtn = Instance.new("TextButton")
modeBtn.Size = UDim2.new(1, 0, 1, 0)
modeBtn.BackgroundTransparency = 1
modeBtn.Text = ""
modeBtn.ZIndex = 13
modeBtn.Parent = modeCard
addPress(modeBtn, modeCard)

local modes = {"Auto", "Hold E/Q", "Touch"}
local modeTexts = {
    ["Auto"] = "Auto（自動で実行）",
    ["Hold E/Q"] = "Hold E / Q（長押し）",
    ["Touch"] = "Touch（スマホ用）",
}
local modeIndex = 1
modeVal.Text = modeTexts[_G.InteractionMethod]

modeBtn.MouseButton1Click:Connect(function()
    modeIndex = (modeIndex % #modes) + 1
    _G.InteractionMethod = modes[modeIndex]
    modeVal.Text = modeTexts[_G.InteractionMethod]
    showToast("操作モード：" .. modeVal.Text)
end)

-- Toggle switch factory
local function createToggle(y, caption, initial, onChange)
    local card = makeCard(y, 46)

    local lab = Instance.new("TextLabel")
    lab.Size = UDim2.new(1, -84, 1, 0)
    lab.Position = UDim2.new(0, 10, 0, 0)
    lab.BackgroundTransparency = 1
    lab.Text = caption
    lab.TextColor3 = C_TEXT
    lab.TextSize = 13
    lab.Font = Enum.Font.GothamBold
    lab.TextXAlignment = Enum.TextXAlignment.Left
    lab.TextTruncate = Enum.TextTruncate.AtEnd
    lab.ZIndex = 12
    lab.Parent = card

    local track = Instance.new("Frame")
    track.Size = UDim2.new(0, 52, 0, 30)
    track.Position = UDim2.new(1, -62, 0, 8)
    track.BackgroundColor3 = initial and C_DEEP or C_SURFACE
    track.BorderSizePixel = 0
    track.ZIndex = 12
    track.Parent = card
    addCorner(track, 15)

    local knob = Instance.new("Frame")
    knob.Size = UDim2.new(0, 24, 0, 24)
    knob.Position = initial and UDim2.new(0, 25, 0, 3) or UDim2.new(0, 3, 0, 3)
    knob.BackgroundColor3 = C_WHITE
    knob.BorderSizePixel = 0
    knob.ZIndex = 13
    knob.Parent = track
    addCorner(knob, 12)

    local btn = Instance.new("TextButton")
    btn.Size = UDim2.new(1, 0, 1, 0)
    btn.BackgroundTransparency = 1
    btn.Text = ""
    btn.ZIndex = 14
    btn.Parent = card
    addPress(btn, card)

    local state = initial
    btn.MouseButton1Click:Connect(function()
        state = not state
        TweenService:Create(knob, TweenInfo.new(0.16, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {Position = state and UDim2.new(0, 25, 0, 3) or UDim2.new(0, 3, 0, 3)}):Play()
        TweenService:Create(track, TweenInfo.new(0.16, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {BackgroundColor3 = state and C_DEEP or C_SURFACE}):Play()
        onChange(state)
    end)
end

createToggle(310, "Labubuを残す（売らない）", _G.KeepLabubus, function(state)
    _G.KeepLabubus = state
    showToast(state and "残すモード ON：満杯になったら止まるよ" or "残すモード OFF：満杯になったら自動で売るよ")
end)

createToggle(362, "セーフモード", _G.SafeMode, function(state)
    _G.SafeMode = state
    showToast(state and "セーフモード ON：なめらかに移動" or "セーフモード OFF：瞬間移動（速いけど目立つ）")
end)

createToggle(414, "高レアだけ狙う", _G.RareOnly, function(state)
    _G.RareOnly = state
    showToast(state and "高レアだけ：神話級・神・秘密・限定のみ" or "高レアだけ OFF：全部が対象")
end)

-- Run / Stop button (single toggle)
local runButton = Instance.new("TextButton")
runButton.Size = UDim2.new(1, -24, 0, 50)
runButton.Position = UDim2.new(0, 12, 0, 466)
runButton.BackgroundColor3 = C_DEEP
runButton.Text = "スタート"
runButton.TextColor3 = C_WHITE
runButton.TextSize = 16
runButton.Font = Enum.Font.GothamBold
runButton.BorderSizePixel = 0
runButton.ZIndex = 11
runButton.Parent = mainFrame
addCorner(runButton, 12)
addPress(runButton)

-- Status line
local statusLabel = Instance.new("TextLabel")
statusLabel.Size = UDim2.new(1, -24, 0, 18)
statusLabel.Position = UDim2.new(0, 12, 0, 522)
statusLabel.BackgroundTransparency = 1
statusLabel.Text = "状態：待機中"
statusLabel.TextColor3 = C_MUTED
statusLabel.TextSize = 11
statusLabel.Font = Enum.Font.Gotham
statusLabel.TextXAlignment = Enum.TextXAlignment.Left
statusLabel.ZIndex = 11
statusLabel.Parent = mainFrame

-- Running-state sync (also catches the engine stopping itself)
local uiRunning = false
local lastAction = 0

local function setRunningVisual(running)
    uiRunning = running
    if running then
        runButton.Text = "ストップ"
        runButton.BackgroundColor3 = C_ACCENT
        statusLabel.Text = "状態：実行中…"
        statusDot.BackgroundColor3 = C_DEEP
    else
        runButton.Text = "スタート"
        runButton.BackgroundColor3 = C_DEEP
        statusLabel.Text = "状態：待機中"
        statusDot.BackgroundColor3 = C_SURFACE
    end
end

runButton.MouseButton1Click:Connect(function()
    lastAction = tick()
    if _G.AutoTakeRunning then
        stopAutoTake()
        setRunningVisual(false)
        showToast("止めたよ")
    else
        if not _G.BaseCFrame then
            showToast("先に基地を登録してね")
            return
        end
        startAutoTake()
        setRunningVisual(true)
        showToast("開始したよ")
    end
end)

task.spawn(function()
    while screenGui.Parent do
        baseVal.Text = _G.BaseCFrame and "登録済み" or "未登録"
        if _G.AutoTakeRunning ~= uiRunning then
            local wasRunning = uiRunning
            setRunningVisual(_G.AutoTakeRunning)
            if wasRunning and not _G.AutoTakeRunning and tick() - lastAction > 1 then
                showToast("拠点がいっぱいになって止まったよ")
            end
        end
        task.wait(0.4)
    end
end)

-- Status dot pulse while running
task.spawn(function()
    while screenGui.Parent do
        if uiRunning then
            TweenService:Create(statusDot, TweenInfo.new(0.45, Enum.EasingStyle.Quad, Enum.EasingDirection.InOut), {Size = UDim2.new(0, 13, 0, 13)}):Play()
            task.wait(0.45)
            if screenGui.Parent then
                TweenService:Create(statusDot, TweenInfo.new(0.45, Enum.EasingStyle.Quad, Enum.EasingDirection.InOut), {Size = UDim2.new(0, 10, 0, 10)}):Play()
                task.wait(0.45)
            end
        else
            task.wait(0.3)
        end
    end
end)

-- Full Script Termination
local function killEverything()
    stopAutoTake()

    pcall(function()
        VirtualInputManager:SendKeyEvent(false, Enum.KeyCode.Q, false, game)
        VirtualInputManager:SendKeyEvent(false, Enum.KeyCode.E, false, game)
    end)

    screenGui:Destroy()
    print("[Auto-Take] Tasks killed and GUI destroyed.")
end

-- Draggable UI Setup
local function enableDragging(frame, clickCallback)
    local dragging, dragInput, dragStart, startPos
    local totalDragDistance = 0

    frame.InputBegan:Connect(function(input)
        if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
            dragging = true
            dragStart = input.Position
            startPos = frame.Position
            totalDragDistance = 0

            input.Changed:Connect(function()
                if input.UserInputState == Enum.UserInputState.End then
                    dragging = false
                    if clickCallback and totalDragDistance < 8 then
                        clickCallback()
                    end
                end
            end)
        end
    end)

    frame.InputChanged:Connect(function(input)
        if input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch then
            dragInput = input
        end
    end)

    UserInputService.InputChanged:Connect(function(input)
        if input == dragInput and dragging then
            local delta = input.Position - dragStart
            totalDragDistance = (input.Position - dragStart).Magnitude
            frame.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
        end
    end)
end

enableDragging(mainFrame, nil)
enableDragging(miniBtn, function()
    mainFrame.Visible = true
    miniBtn.Visible = false
end)

minimizeButton.MouseButton1Click:Connect(function()
    mainFrame.Visible = false
    miniBtn.Visible = true
end)

closeButton.MouseButton1Click:Connect(killEverything)

-- ============================================================
-- BaseTP mini panel (merged from BaseTP v3)
-- Shares the same registered base (_G.BaseCFrame) with the farm:
-- registering in either place updates both. Its teleport is the
-- original BaseTP behavior: instant, local player, +3 studs up.
-- This panel lives in its own ScreenGui, so closing the farm
-- window does not remove it.
-- ============================================================
if guiParent:FindFirstChild("BaseTP") then
    guiParent.BaseTP:Destroy()
end

local btpGui = Instance.new("ScreenGui")
btpGui.Name = "BaseTP"
btpGui.ResetOnSpawn = false
btpGui.DisplayOrder = 9
btpGui.Parent = guiParent

local function btpPress(b, s)
    b.MouseButton1Down:Connect(function()
        TweenService:Create(s, TweenInfo.new(0.08), {Scale = 0.92}):Play()
    end)
    b.MouseButton1Up:Connect(function()
        TweenService:Create(s, TweenInfo.new(0.22, Enum.EasingStyle.Back, Enum.EasingDirection.Out), {Scale = 1}):Play()
    end)
    b.MouseLeave:Connect(function()
        TweenService:Create(s, TweenInfo.new(0.15), {Scale = 1}):Play()
    end)
end

local btpFrame = Instance.new("Frame")
btpFrame.Size = UDim2.new(0, 176, 0, 144)
btpFrame.Position = UDim2.new(1, -186, 0.35, 0)
btpFrame.BackgroundColor3 = C_BG
btpFrame.BorderSizePixel = 0
btpFrame.ZIndex = 10
btpFrame.Parent = btpGui
addCorner(btpFrame, 12)
local btpStroke = Instance.new("UIStroke")
btpStroke.Color = C_ACCENT
btpStroke.Transparency = 0.45
btpStroke.Thickness = 1
btpStroke.Parent = btpFrame
local btpScale = Instance.new("UIScale")
btpScale.Scale = 0
btpScale.Parent = btpFrame

local btpHandle = Instance.new("TextButton")
btpHandle.Size = UDim2.new(0, 124, 0, 26)
btpHandle.Position = UDim2.new(0, 10, 0, 8)
btpHandle.Text = "≡  BaseTP"
btpHandle.Font = Enum.Font.GothamBold
btpHandle.TextSize = 13
btpHandle.BackgroundColor3 = C_SURFACE
btpHandle.TextColor3 = C_TEXT
btpHandle.BorderSizePixel = 0
btpHandle.AutoButtonColor = false
btpHandle.ZIndex = 11
btpHandle.Parent = btpFrame
addCorner(btpHandle, 12)

local btpClose = Instance.new("TextButton")
btpClose.Size = UDim2.new(0, 26, 0, 26)
btpClose.Position = UDim2.new(0, 140, 0, 8)
btpClose.Text = "✕"
btpClose.Font = Enum.Font.GothamBold
btpClose.TextSize = 13
btpClose.BackgroundColor3 = C_ACCENT
btpClose.TextColor3 = C_WHITE
btpClose.BorderSizePixel = 0
btpClose.AutoButtonColor = false
btpClose.ZIndex = 11
btpClose.Parent = btpFrame
addCorner(btpClose, 12)
local btpCloseScale = Instance.new("UIScale")
btpCloseScale.Parent = btpClose
btpPress(btpClose, btpCloseScale)

local btpOpen = Instance.new("TextButton")
btpOpen.Size = UDim2.new(0, 46, 0, 46)
btpOpen.Position = UDim2.new(1, -56, 0.35, 0)
btpOpen.Text = "TP"
btpOpen.Font = Enum.Font.GothamBold
btpOpen.TextSize = 15
btpOpen.BackgroundColor3 = C_ACCENT
btpOpen.TextColor3 = C_WHITE
btpOpen.BorderSizePixel = 0
btpOpen.AutoButtonColor = false
btpOpen.Visible = false
btpOpen.ZIndex = 10
btpOpen.Parent = btpGui
addCircle(btpOpen)
local btpOpenStroke = Instance.new("UIStroke")
btpOpenStroke.Color = C_ACCENT
btpOpenStroke.Transparency = 0.45
btpOpenStroke.Thickness = 1
btpOpenStroke.Parent = btpOpen
local btpOpenScale = Instance.new("UIScale")
btpOpenScale.Parent = btpOpen
btpPress(btpOpen, btpOpenScale)

local btpPanelOpen = true
local function btpSetPanel(open)
    if open == btpPanelOpen then return end
    btpPanelOpen = open
    if open then
        btpFrame.Visible = true
        btpOpen.Visible = false
        TweenService:Create(btpScale, TweenInfo.new(0.28, Enum.EasingStyle.Back, Enum.EasingDirection.Out), {Scale = 1}):Play()
    else
        btpOpen.Visible = true
        local tw = TweenService:Create(btpScale, TweenInfo.new(0.18, Enum.EasingStyle.Quad, Enum.EasingDirection.In), {Scale = 0})
        tw:Play()
        tw.Completed:Connect(function()
            if not btpPanelOpen then btpFrame.Visible = false end
        end)
    end
end

btpClose.MouseButton1Click:Connect(function() btpSetPanel(false) end)
-- (btpOpen click handler is registered further below, after the
-- teleport helper exists: single tap opens, double tap goes home)

local btpToast = Instance.new("TextLabel")
btpToast.Size = UDim2.new(0, 260, 0, 38)
btpToast.AnchorPoint = Vector2.new(0.5, 0)
btpToast.Position = UDim2.new(0.5, 0, 0, -50)
btpToast.BackgroundColor3 = C_SURFACE
btpToast.TextColor3 = C_TEXT
btpToast.Font = Enum.Font.Gotham
btpToast.TextSize = 14
btpToast.BorderSizePixel = 0
btpToast.Visible = false
btpToast.ZIndex = 50
btpToast.Parent = btpGui
addCorner(btpToast, 12)
local btpToastStroke = Instance.new("UIStroke")
btpToastStroke.Color = C_ACCENT
btpToastStroke.Transparency = 0.45
btpToastStroke.Thickness = 1
btpToastStroke.Parent = btpToast

local btpToastToken = 0
local function btpShowToast(text)
    btpToastToken = btpToastToken + 1
    local my = btpToastToken
    btpToast.Text = text
    btpToast.Visible = true
    TweenService:Create(btpToast, TweenInfo.new(0.25, Enum.EasingStyle.Back, Enum.EasingDirection.Out), {Position = UDim2.new(0.5, 0, 0, 14)}):Play()
    task.delay(1.8, function()
        if my ~= btpToastToken then return end
        local tw = TweenService:Create(btpToast, TweenInfo.new(0.25), {Position = UDim2.new(0.5, 0, 0, -50)})
        tw:Play()
        tw.Completed:Wait()
        if my == btpToastToken then btpToast.Visible = false end
    end)
end

local btpShaking = false
local function btpShake()
    if btpShaking then return end
    btpShaking = true
    local origin = btpFrame.Position
    local steps = {8, -8, 5, -5, 0}
    task.spawn(function()
        for _, dx in ipairs(steps) do
            local tw = TweenService:Create(btpFrame, TweenInfo.new(0.05), {Position = UDim2.new(origin.X.Scale, origin.X.Offset + dx, origin.Y.Scale, origin.Y.Offset)})
            tw:Play()
            tw.Completed:Wait()
        end
        btpFrame.Position = origin
        btpShaking = false
    end)
end

local function btpMakeBtn(text, y, color, textColor)
    local b = Instance.new("TextButton")
    b.Size = UDim2.new(0, 156, 0, 42)
    b.Position = UDim2.new(0, 10, 0, y)
    b.Text = text
    b.Font = Enum.Font.GothamBold
    b.TextSize = 15
    b.BackgroundColor3 = color
    b.TextColor3 = textColor
    b.BorderSizePixel = 0
    b.ClipsDescendants = true
    b.AutoButtonColor = false
    b.ZIndex = 11
    b.Parent = btpFrame
    addCorner(b, 12)
    local s = Instance.new("UIScale")
    s.Parent = b
    btpPress(b, s)
    return b
end

local function btpRipple(b)
    local mouse = localPlayer:GetMouse()
    local rx = mouse.X - b.AbsolutePosition.X
    local ry = mouse.Y - b.AbsolutePosition.Y
    if rx < 0 or ry < 0 or rx > b.AbsoluteSize.X or ry > b.AbsoluteSize.Y then
        rx = b.AbsoluteSize.X / 2
        ry = b.AbsoluteSize.Y / 2
    end
    local r = Instance.new("Frame")
    r.AnchorPoint = Vector2.new(0.5, 0.5)
    r.Position = UDim2.new(0, rx, 0, ry)
    r.Size = UDim2.new(0, 0, 0, 0)
    r.BackgroundColor3 = C_WHITE
    r.BackgroundTransparency = 0.45
    r.BorderSizePixel = 0
    r.ZIndex = 12
    r.Parent = b
    addCircle(r)
    local d = math.max(b.AbsoluteSize.X, b.AbsoluteSize.Y) * 1.6
    local tw = TweenService:Create(r, TweenInfo.new(0.35, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {Size = UDim2.new(0, d, 0, d), BackgroundTransparency = 1})
    tw:Play()
    tw.Completed:Connect(function() r:Destroy() end)
end

local btpSave = btpMakeBtn("1: ベース登録", 42, C_ACCENT, C_WHITE)
local btpTp = btpMakeBtn("2: ベースに戻る", 92, C_SURFACE, C_TEXT)
local btpBusy = false

btpSave.MouseButton1Click:Connect(function()
    btpRipple(btpSave)
    if btpBusy then return end
    local hrp = localPlayer.Character and localPlayer.Character:FindFirstChild("HumanoidRootPart")
    if not hrp then
        btpShake()
        btpShowToast("キャラが見つからない…")
        return
    end
    btpBusy = true
    local cf = hrp.CFrame
    btpSave.Text = "登録中…"
    task.wait(0.4)
    _G.BaseCFrame = cf
    btpSave.Text = "✓ 登録OK!"
    btpShowToast("ベースを登録したよ ✓")
    task.wait(0.9)
    btpSave.Text = "1: ベース登録"
    btpBusy = false
end)

local function btpTeleportHome()
    if not _G.BaseCFrame then
        btpShake()
        btpShowToast("先に「1: ベース登録」を押してね")
        return
    end
    local hrp = localPlayer.Character and localPlayer.Character:FindFirstChild("HumanoidRootPart")
    if not hrp then
        btpShake()
        btpShowToast("キャラが見つからない…")
        return
    end
    hrp.CFrame = _G.BaseCFrame + Vector3.new(0, 3, 0)
    btpShowToast("ベースに戻ったよ ✓")
end

btpTp.MouseButton1Click:Connect(function()
    btpRipple(btpTp)
    btpTeleportHome()
end)

-- Minimized TP button: single tap opens the panel (after a short
-- wait to tell it apart), double tap teleports straight home.
local btpLastTap = 0
btpOpen.MouseButton1Click:Connect(function()
    local now = tick()
    if now - btpLastTap < 0.35 then
        btpLastTap = 0
        if not _G.BaseCFrame then
            btpSetPanel(true)
            btpShowToast("先に「1: ベース登録」を押してね")
        else
            btpTeleportHome()
        end
    else
        btpLastTap = now
        task.delay(0.36, function()
            if btpLastTap == now then
                btpLastTap = 0
                btpSetPanel(true)
            end
        end)
    end
end)

local btpDragging = false
local btpDragInput, btpDragStart, btpStartPos

btpHandle.InputBegan:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.Touch or input.UserInputType == Enum.UserInputType.MouseButton1 then
        btpDragging = true
        btpDragStart = input.Position
        btpStartPos = btpFrame.Position
        input.Changed:Connect(function()
            if input.UserInputState == Enum.UserInputState.End then
                btpDragging = false
            end
        end)
    end
end)

btpHandle.InputChanged:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.Touch or input.UserInputType == Enum.UserInputType.MouseMovement then
        btpDragInput = input
    end
end)

UserInputService.InputChanged:Connect(function(input)
    if btpDragging and input == btpDragInput then
        local delta = input.Position - btpDragStart
        btpFrame.Position = UDim2.new(btpStartPos.X.Scale, btpStartPos.X.Offset + delta.X, btpStartPos.Y.Scale, btpStartPos.Y.Offset + delta.Y)
    end
end)

TweenService:Create(btpScale, TweenInfo.new(0.3, Enum.EasingStyle.Back, Enum.EasingDirection.Out), {Scale = 1}):Play()
