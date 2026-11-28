// Gebruikersdata uit Supabase: laden, streak, punten, water, maaltijden en recepten opslaan, profieldoelen.
// Klassiek script (geen module): deelt globale functies en variabelen met de andere bestanden in js/.
// Zie ARCHITECTURE.md voor de laadvolgorde.

// ==========================================
// DATABASE LOGICA
// ==========================================
async function calculateStreak() {
    if (!currentUser) return;
    const { data } = await window.supabaseClient.from('meals')
        .select('date')
        .eq('user_id', currentUser.id)
        .order('date', { ascending: false });

    if (!data || data.length === 0) {
        appState.streak = 0;
        return;
    }

    const uniqueDates = [...new Set(data.map(d => d.date))];
    let streak = 0;
    let checkDate = new Date();

    for (let i = 0; i < uniqueDates.length; i++) {
        let dStr = formatDateLocal(checkDate);
        if (uniqueDates.includes(dStr)) {
            streak++;
            checkDate.setDate(checkDate.getDate() - 1);
        } else {
            if (i === 0) {
                checkDate.setDate(checkDate.getDate() - 1);
                dStr = formatDateLocal(checkDate);
                if (uniqueDates.includes(dStr)) {
                    streak++;
                    checkDate.setDate(checkDate.getDate() - 1);
                    continue;
                }
            }
            break;
        }
    }
    appState.streak = streak;
    await window.supabaseClient
        .from('profiles')
        .update({ streak: appState.streak })
        .eq('id', currentUser.id);
}

function getDefaultDisplayName() {
    if (appState.displayName) return appState.displayName;
    const saved = localStorage.getItem('takkie_display_name');
    if (saved) return saved;
    if (currentUser && currentUser.email) {
        const prefix = currentUser.email.split('@')[0];
        return prefix.charAt(0).toUpperCase() + prefix.slice(1);
    }
    return 'Keto Maatje';
}

async function loadDateLog(dateStr) {
    if (!currentUser) return;
    const targetDate = dateStr || getTodayString();
    appState.activeDate = (targetDate === getTodayString()) ? null : targetDate;

    const { data: logData } = await window.supabaseClient
        .from('daily_logs')
        .select('*')
        .eq('user_id', currentUser.id)
        .eq('date', targetDate)
        .maybeSingle();

    if (logData) {
        appState.dailyLogId = logData.id;
        appState.water = logData.water || 0;
    } else {
        const { data: newLog } = await window.supabaseClient
            .from('daily_logs')
            .insert([{ user_id: currentUser.id, date: targetDate, water: 0 }])
            .select()
            .single();
        if (newLog) {
            appState.dailyLogId = newLog.id;
            appState.water = 0;
        }
    }

    const { data: mealsData } = await window.supabaseClient
        .from('meals')
        .select('*')
        .eq('user_id', currentUser.id)
        .eq('date', targetDate);
    appState.meals = mealsData || [];

    // Laad ook de maaltijden van de dag vóór targetDate voor de "🔄 Gisteren" dropdown
    const [y, m, d] = targetDate.split('-').map(Number);
    const prevDateObj = new Date(y, m - 1, d);
    prevDateObj.setDate(prevDateObj.getDate() - 1);
    const prevDateStr = formatDateLocal(prevDateObj);
    const { data: yesterdayMealsData } = await window.supabaseClient
        .from('meals')
        .select('*')
        .eq('user_id', currentUser.id)
        .eq('date', prevDateStr);
    appState.yesterdayMeals = yesterdayMealsData || [];

    renderApp();
}

async function loadAdminUsersList() {
    if (!authenticatedUser) {
        appState.isAdmin = false;
        appState.adminUsers = [];
        return;
    }

    const { data: authProfile } = await window.supabaseClient
        .from('profiles')
        .select('is_admin, email, display_name')
        .eq('id', authenticatedUser.id)
        .maybeSingle();

    // Sla het e-mailadres op in het eigen profiel als dat nog ontbreekt
    if (authProfile && !authProfile.email && authenticatedUser.email) {
        await window.supabaseClient
            .from('profiles')
            .update({ email: authenticatedUser.email })
            .eq('id', authenticatedUser.id);
    }

    appState.isAdmin = !!(authProfile && authProfile.is_admin === true);
    if (!appState.isAdmin) {
        appState.adminUsers = [];
        return;
    }

    // Probeer eerst de RPC admin_list_users (haalt alle gebruikers uit auth.users + profiles)
    const { data: rpcUsers, error: rpcErr } = await window.supabaseClient.rpc('admin_list_users');
    if (!rpcErr && Array.isArray(rpcUsers) && rpcUsers.length > 0) {
        appState.adminUsers = rpcUsers;
        return;
    }

    // Fallback: lees direct uit de profiles tabel
    const { data: profUsers } = await window.supabaseClient
        .from('profiles')
        .select('id, email, display_name, is_admin');
    appState.adminUsers = (profUsers || []).map(p => ({
        id: p.id,
        email: p.email || '',
        display_name: p.display_name || (p.email ? p.email.split('@')[0] : p.id.slice(0, 8)),
        is_admin: !!p.is_admin
    }));
}

async function switchActiveUserAsAdmin(targetUserId) {
    if (!appState.isAdmin || !authenticatedUser) return;
    if (!targetUserId || targetUserId === authenticatedUser.id) {
        currentUser = authenticatedUser;
    } else {
        const found = (appState.adminUsers || []).find(u => u.id === targetUserId);
        currentUser = {
            id: targetUserId,
            email: found?.email || '',
            display_name: found?.display_name || ''
        };
    }

    // Reset actieve datum naar vandaag en herlaad alle data voor de geselecteerde gebruiker
    appState.activeDate = null;
    appState.returnToHistoryDay = false;
    await loadUserData();
    if (document.getElementById('tab-history')?.classList.contains('active') && typeof renderHistory === 'function') {
        await renderHistory();
    }
}

async function loadUserData() {
    if (!currentUser) return;
    const today = getTodayString();

    await loadAdminUsersList();

    const { data: profileData } = await window.supabaseClient
        .from('profiles')
        .select('*')
        .eq('id', currentUser.id)
        .maybeSingle();

    if (profileData) {
        appState.points = profileData.points || 0;
        appState.goals.carbs = profileData.goal_carbs || 25;
        appState.goals.fat = profileData.goal_fat || 110;
        appState.goals.protein = profileData.goal_protein || 90;
        appState.goals.kcal = profileData.goal_kcal || 2000;
        appState.displayName = profileData.display_name || (currentUser.email ? currentUser.email.split('@')[0] : 'Keto Maatje');
        appState.petChoice = profileData.pet_choice || localStorage.getItem('takkie_pet_choice') || 'takkie';
        if (profileData.gemini_api_key) {
            appState.geminiApiKey = profileData.gemini_api_key.trim();
        }
    } else {
        appState.displayName = currentUser.email ? currentUser.email.split('@')[0] : 'Keto Maatje';
        await window.supabaseClient.from('profiles').upsert([{
            id: currentUser.id,
            email: currentUser.email || null,
            points: 0,
            goal_carbs: 25,
            goal_fat: 110,
            goal_protein: 90,
            goal_kcal: 2000
        }]);
    }

    if (!appState.geminiApiKey) {
        await getGeminiApiKey();
    }

    await loadDateLog(today);

    const { data: recipesData } = await window.supabaseClient
        .from('recipes')
        .select('*')
        .eq('user_id', currentUser.id);
    appState.recipes = recipesData || [];

    const { data: savedItemsData } = await window.supabaseClient
        .from('saved_items')
        .select('*')
        .eq('user_id', currentUser.id);
    appState.savedItems = savedItemsData || [];

    if (typeof loadFoodProductsDatabase === 'function') {
        await loadFoodProductsDatabase();
    }

    await calculateStreak();
    renderApp();
}

async function addPoints(amount) {
    if (!currentUser) return;
    appState.points += amount;
    renderApp();
    await window.supabaseClient
        .from('profiles')
        .update({ points: appState.points })
        .eq('id', currentUser.id);
}

async function updateWater(amount) {
    if (!currentUser || !appState.dailyLogId) return;
    appState.water = amount;
    renderApp();
    await window.supabaseClient
        .from('daily_logs')
        .update({ water: amount })
        .eq('id', appState.dailyLogId);
}

async function saveMeal(type, name, carbs, fat, protein) {
    if (!currentUser) return;
    const activeDate = getActiveDateString();
    const newMeal = {
        user_id: currentUser.id,
        date: activeDate,
        type,
        name,
        carbs: Number(carbs) || 0,
        fat: Number(fat) || 0,
        protein: Number(protein) || 0
    };
    const { data: inserted } = await window.supabaseClient
        .from('meals')
        .insert([newMeal])
        .select()
        .single();
    appState.meals.push(inserted || newMeal);
    await calculateStreak();
    renderApp();
    if (typeof celebrateHomePet === 'function') {
        const isDrink = (type || '').includes('Drank');
        celebrateHomePet(isDrink ? 'drink' : 'meal');
    }
}

async function saveRecipe(name, carbs, fat, protein, kcal, ingredients, prep) {
    if (!currentUser) return null;
    const newRecipe = {
        user_id: currentUser.id,
        name,
        carbs: formatGramLabel(carbs, 'g KH'),
        fat: formatGramLabel(fat, 'g Vet'),
        protein: formatGramLabel(protein, 'g Eiwit'),
        kcal: formatGramLabel(kcal, ' kcal'),
        ingredients,
        prep
    };
    const { data: inserted } = await window.supabaseClient
        .from('recipes')
        .insert([newRecipe])
        .select()
        .single();
    const saved = inserted || newRecipe;
    appState.recipes.push(saved);
    renderApp();
    return appState.recipes.length - 1;
}

async function repeatYesterdayMeals() {
    if (!currentUser) return;
    const targetDate = getActiveDateString();
    const [y, m, d] = targetDate.split('-').map(Number);
    const prevDateObj = new Date(y, m - 1, d);
    prevDateObj.setDate(prevDateObj.getDate() - 1);
    const yesterday = formatDateLocal(prevDateObj);
    const { data: yesterdayMeals } = await window.supabaseClient
        .from('meals')
        .select('*')
        .eq('user_id', currentUser.id)
        .eq('date', yesterday);

    if (!yesterdayMeals || yesterdayMeals.length === 0) {
        const msg = "Woef! We vonden geen gelogde hapjes van gisteren. Voeg vandaag lekker iets nieuws toe!";
        const speechEl = document.getElementById('takkie-speech');
        if (speechEl) speechEl.innerText = `"${msg}"`;
        showInlineMessage('btn-repeat', msg, 'info');
        return;
    }

    const toInsert = yesterdayMeals.map(m => ({
        user_id: currentUser.id,
        date: targetDate,
        type: m.type,
        name: m.name,
        carbs: Number(m.carbs) || 0,
        fat: Number(m.fat) || 0,
        protein: Number(m.protein) || 0
    }));

    const { data: inserted } = await window.supabaseClient
        .from('meals')
        .insert(toInsert)
        .select();

    if (inserted && inserted.length > 0) {
        appState.meals.push(...inserted);
    } else {
        appState.meals.push(...toInsert);
    }

    await calculateStreak();
    await addPoints(10);
    const speechEl = document.getElementById('takkie-speech');
    if (speechEl) {
        speechEl.innerText = `"Woef! We hebben je ${toInsert.length} hapje(s) van gisteren weer klaargezet!"`;
    }
}

async function updateProfileGoals() {
    if (!currentUser) return;
    appState.goals.carbs = parseInt(document.getElementById('slider-carbs').value, 10);
    appState.goals.fat = parseInt(document.getElementById('slider-fat').value, 10);
    appState.goals.protein = parseInt(document.getElementById('slider-protein').value, 10);
    appState.goals.kcal = parseInt(document.getElementById('slider-kcal').value, 10);
    renderApp();
    await window.supabaseClient.from('profiles').update({
        goal_carbs: appState.goals.carbs,
        goal_fat: appState.goals.fat,
        goal_protein: appState.goals.protein,
        goal_kcal: appState.goals.kcal
    }).eq('id', currentUser.id);
}
