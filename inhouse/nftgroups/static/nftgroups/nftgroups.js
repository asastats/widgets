/**
 * @file My NFT groups (request #30): a reader's own groups of NFTs at the top of
 * the NFT section. Kept in the browser per page; signed-in readers at Intro and
 * up also keep them on their account. See docs/logbook.md, inhouse/nftgroups.
 */
(function () {
  "use strict";

  var LIMITS = { groups: 20, items: 500, collections: 10, name: 40 };
  var NEW = "__new__";

  /** {root, page, key, groupsUrl, itemsUrl, signedIn, sync, csrf, groups}; null until init. */
  var state = null;

  /** @returns {string} the token the account answer carried, else the CSRF cookie, else "". */
  function csrf() {
    if (state && state.csrf) return state.csrf;
    var match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  /** @returns {Array} the groups stored in this browser for this page. */
  function loadLocal() {
    try {
      var groups = JSON.parse(window.localStorage.getItem(state.key) || "[]");
      return Array.isArray(groups) ? groups : [];
    } catch (error) {
      return [];
    }
  }

  /**
   * @param {string} key - localStorage key.
   * @param {?string} value - stored, or removed when null.
   */
  function store(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (error) {
      /* storage full or disabled: the account copy still saves */
    }
  }

  /**
   * Store the groups in this browser and, when allowed, on the account.
   * `<key>:unsynced` marks an account save that failed, so the next load
   * sends this browser's groups rather than taking the stale account copy.
   */
  function save() {
    store(state.key, JSON.stringify(state.groups));
    if (!state.sync) return Promise.resolve();
    return fetch(state.groupsUrl, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrf() },
      body: JSON.stringify({ groups: state.groups }),
    })
      .then(function (response) {
        if (!response.ok) throw response.status;
        store(state.key + ":unsynced", null);
      })
      .catch(function () {
        store(state.key + ":unsynced", "1");
      });
  }

  /**
   * @param {Object} group - {name, items}.
   * @returns {number} how many collections the group draws from.
   */
  function collections(group) {
    var seen = {};
    group.items.forEach(function (item) {
      seen[item.c] = true;
    });
    return Object.keys(seen).length;
  }

  /**
   * @param {Object} group - {name, items}.
   * @returns {string} "Name (2)", or "Name (2 + all of Al Goanna)" with whole collections.
   */
  function label(group) {
    var ids = group.items.filter(function (item) {
      return !item.all;
    }).length;
    var parts = ids || group.items.length === ids ? [String(ids)] : [];
    group.items.forEach(function (item) {
      if (item.all) parts.push("all of " + item.c);
    });
    return group.name + " (" + parts.join(" + ") + ")";
  }

  /** @returns {number} items across every group of the page. */
  function itemCount() {
    return state.groups.reduce(function (sum, group) {
      return sum + group.items.length;
    }, 0);
  }

  /**
   * Add `item` to the group called `name`, making the group when it is new.
   * @param {string} name - the group's name.
   * @param {Object} item - {c, id} or {c, all: true}.
   * @returns {string} "" when added, else why not.
   */
  function addItem(name, item) {
    name = String(name || "").trim().slice(0, LIMITS.name);
    if (!name) return "A group needs a name.";
    var group = state.groups.filter(function (each) {
      return each.name === name;
    })[0];
    if (!group) {
      if (state.groups.length >= LIMITS.groups) return "You can keep " + LIMITS.groups + " groups on a page.";
      group = { name: name, items: [] };
      state.groups.push(group);
    }
    var exists = group.items.some(function (each) {
      return each.c === item.c && (item.all ? each.all : each.id === item.id);
    });
    if (exists) return "";
    var whole = group.items.some(function (each) {
      return each.c === item.c && each.all;
    });
    if (whole) return "This NFT is already in " + group.name + " with all of " + item.c + ".";
    if (itemCount() >= LIMITS.items) return "A page can hold " + LIMITS.items + " grouped NFTs.";
    var copy = { name: group.name, items: group.items.concat([item]) };
    if (collections(copy) > LIMITS.collections) {
      return "A group can draw from " + LIMITS.collections + " collections.";
    }
    if (item.all) {
      // the whole collection covers its single NFTs
      group.items = group.items.filter(function (each) {
        return each.c !== item.c;
      });
    }
    group.items.push(item);
    return "";
  }

  /** @param {string} name - the group to drop. */
  function removeGroup(name) {
    state.groups = state.groups.filter(function (group) {
      return group.name !== name;
    });
  }

  /**
   * @param {string} name - the group.
   * @param {number} id - the NFT to take out of it.
   */
  function removeItem(name, id) {
    state.groups.forEach(function (group) {
      if (group.name === name) {
        group.items = group.items.filter(function (item) {
          return item.id !== id;
        });
      }
    });
  }

  /**
   * @param {string} name - the group.
   * @param {string} collection - the collection whose "all of" entry goes.
   */
  function removeCollection(name, collection) {
    state.groups.forEach(function (group) {
      if (group.name === name) {
        group.items = group.items.filter(function (item) {
          return !(item.all && item.c === collection);
        });
      }
    });
  }

  /** @returns {HTMLSelectElement} an "Add to group" choice for one item or collection. */
  function chooser(label) {
    var select = document.createElement("select");
    select.className = "select select-sm";
    select.setAttribute("data-nftgroups-add", "");
    select.setAttribute("aria-label", label);
    var options = [[" ", label]].concat(
      state.groups.map(function (group) {
        return [group.name, group.name];
      }),
      [[NEW, "New group…"]]
    );
    options.forEach(function (pair) {
      var option = document.createElement("option");
      option.value = pair[0];
      option.textContent = pair[1];
      select.appendChild(option);
    });
    return select;
  }

  /** @param {Element} details - an open collection: give it and its NFTs a chooser. */
  function decorate(details) {
    if (!details.querySelector("[data-nftgroups-all]")) {
      var whole = chooser("Add the whole collection to a group");
      whole.setAttribute("data-nftgroups-all", "");
      var first = details.querySelector("summary");
      first.parentNode.insertBefore(whole, first.nextSibling);
    }
    details.querySelectorAll(".fitem[id]").forEach(function (item) {
      if (!/^\d+$/.test(item.id) || item.querySelector("[data-nftgroups-add]")) return;
      item.appendChild(chooser("Add to a group"));
    });
  }

  /** Re-draw every chooser, so new groups show in them. */
  function refreshChoosers() {
    document.querySelectorAll("[data-nftgroups-add]").forEach(function (select) {
      select.parentNode.removeChild(select);
    });
    document.querySelectorAll("details[data-collection-name][open]").forEach(decorate);
  }

  /**
   * @param {Element} body - where the group's NFTs go.
   * @param {Object} group - {name, items}.
   * @returns {Promise} the items fetched and shown.
   */
  function loadItems(body, group) {
    body.textContent = "Loading…";
    return fetch(state.itemsUrl, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group: group }),
    })
      .then(function (response) {
        if (!response.ok) throw response.status;
        return response.text();
      })
      .then(function (html) {
        body.innerHTML = html;
        // the same NFTs are in their collections: no second element with their id
        body.querySelectorAll(".fitem[id]").forEach(function (item) {
          var id = Number(item.id);
          var single = group.items.some(function (each) {
            return each.id === id;
          });
          var holder = item.closest("[data-nftgroups-collection]");
          var button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-xs btn-ghost";
          if (single || !holder) {
            button.textContent = "Remove from group";
            button.setAttribute("data-nftgroups-remove", item.id);
          } else {
            // here through "all of" its collection: only that entry can go
            button.textContent = "Remove all of " + holder.getAttribute("data-nftgroups-collection") + " from group";
            button.setAttribute("data-nftgroups-remove-all", holder.getAttribute("data-nftgroups-collection"));
          }
          item.setAttribute("data-nft-id", item.id);
          item.id = "g-" + item.id;
          item.appendChild(button);
        });
      })
      .catch(function () {
        body.textContent = "This group could not be loaded. Close and open it again to retry.";
      });
  }

  /** Draw the "My groups" block at the top of the NFT section. */
  function render() {
    var section = document.querySelector(".nftsec");
    if (!section) return;
    var block = section.querySelector("[data-nftgroups]");
    if (!block) {
      block = document.createElement("div");
      block.className = "mb-3 space-y-2";
      block.setAttribute("data-nftgroups", "");
      section.insertBefore(block, section.firstChild);
    }
    block.textContent = "";
    if (!state.groups.length) {
      block.hidden = true;
      return;
    }
    block.hidden = false;
    var title = document.createElement("p");
    title.className = "text-xs font-semibold opacity-70";
    title.textContent = "My groups" + (state.sync ? "" : " (kept in this browser)");
    block.appendChild(title);
    state.groups.forEach(function (group) {
      var details = document.createElement("details");
      details.className = "rounded-box border border-base-300 p-3";
      details.setAttribute("data-nftgroups-group", group.name);
      var summary = document.createElement("summary");
      summary.className = "cursor-pointer text-sm font-semibold";
      summary.textContent = label(group);
      var drop = document.createElement("button");
      drop.type = "button";
      drop.className = "btn btn-xs btn-ghost";
      drop.textContent = "Delete group";
      drop.setAttribute("data-nftgroups-delete", group.name);
      var body = document.createElement("div");
      body.className = "mt-2 space-y-2";
      details.appendChild(summary);
      details.appendChild(drop);
      details.appendChild(body);
      block.appendChild(details);
    });
  }

  /** @param {Event} event - a chooser changed. */
  function onChange(event) {
    var select = event.target;
    if (!select.hasAttribute || !select.hasAttribute("data-nftgroups-add")) return;
    var collection = select.closest("details[data-collection-name]");
    var name = select.value;
    if (name === NEW) name = window.prompt("Name of the new group:") || "";
    var item = select.hasAttribute("data-nftgroups-all")
      ? { c: collection.getAttribute("data-collection-name"), all: true }
      : { c: collection.getAttribute("data-collection-name"), id: Number(select.parentNode.id) };
    select.value = " ";
    if (!name.trim()) return;
    var refused = addItem(name, item);
    if (refused) {
      window.alert(refused);
      return;
    }
    save();
    render();
    refreshChoosers();
  }

  /** @param {Event} event - any click on the page. */
  function onClick(event) {
    var target = event.target;
    if (!target.getAttribute) return;
    var drop = target.getAttribute("data-nftgroups-delete");
    var remove = target.getAttribute("data-nftgroups-remove");
    var removeAll = target.getAttribute("data-nftgroups-remove-all");
    var group = target.closest("[data-nftgroups-group]");
    if (drop !== null) {
      if (!window.confirm("Delete the group " + drop + "? Its NFTs stay where they are.")) return;
      removeGroup(drop);
    } else if (remove !== null && group) {
      removeItem(group.getAttribute("data-nftgroups-group"), Number(remove));
    } else if (removeAll !== null && group) {
      removeCollection(group.getAttribute("data-nftgroups-group"), removeAll);
    } else {
      return;
    }
    save();
    render();
    refreshChoosers();
  }

  /** @param {Event} event - a `<details>` opened or closed (captured). */
  function onToggle(event) {
    var details = event.target;
    if (!details.open || !details.matches) return;
    if (details.matches("details[data-collection-name]")) {
      decorate(details);
      return;
    }
    var name = details.getAttribute("data-nftgroups-group");
    if (name === null) return;
    var group = state.groups.filter(function (each) {
      return each.name === name;
    })[0];
    if (group) loadItems(details.lastChild, group);
  }

  /** @param {Event} event - htmx 4's `htmx:after:swap`: decorate a collection it filled. */
  function onSwap(event) {
    var details = event.target && event.target.closest && event.target.closest("details[data-collection-name]");
    if (details && details.open) decorate(details);
  }

  /**
   * Take the account's groups when there are any, else offer it this browser's.
   * @returns {Promise} the groups loaded and drawn.
   */
  function syncFromAccount() {
    return fetch(state.groupsUrl, { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (response) {
        if (!response.ok) throw response.status;
        return response.json();
      })
      .then(function (answer) {
        state.sync = Boolean(answer.sync);
        state.csrf = answer.csrf || "";
        var unsynced = false;
        try {
          unsynced = window.localStorage.getItem(state.key + ":unsynced") === "1";
        } catch (error) {
          /* storage disabled: nothing was marked */
        }
        if (state.sync && unsynced) {
          save();
        } else if (answer.groups && answer.groups.length) {
          state.groups = answer.groups;
          store(state.key, JSON.stringify(state.groups));
        } else if (state.sync && state.groups.length) {
          save();
        }
        render();
        refreshChoosers();
      })
      .catch(function () {});
  }

  function init() {
    var root = document.getElementById("nftgroups-root");
    if (!root || root.hasAttribute("data-nftgroups-bound")) return;
    root.setAttribute("data-nftgroups-bound", "");
    var page = root.getAttribute("data-page");
    state = {
      root: root,
      page: page,
      key: "nftgroups:" + page,
      groupsUrl: root.getAttribute("data-groups-url"),
      itemsUrl: root.getAttribute("data-items-url"),
      signedIn: root.getAttribute("data-signed-in") === "1",
      sync: false,
      csrf: "",
      groups: [],
    };
    state.groups = loadLocal();
    document.addEventListener("change", onChange);
    document.addEventListener("click", onClick);
    document.addEventListener("toggle", onToggle, true);
    document.addEventListener("htmx:after:swap", onSwap);
    render();
    refreshChoosers();
    if (state.signedIn) syncFromAccount();
  }

  // A second run of this file (the partial swapped in again) takes over from the first.
  if (window.NftGroups) window.NftGroups.reset();
  init();

  // The jest suite reads window.NftGroups.
  window.NftGroups = {
    LIMITS: LIMITS,
    NEW: NEW,
    init: init,
    addItem: addItem,
    removeGroup: removeGroup,
    removeItem: removeItem,
    removeCollection: removeCollection,
    label: label,
    render: render,
    decorate: decorate,
    loadItems: loadItems,
    onChange: onChange,
    onClick: onClick,
    onToggle: onToggle,
    onSwap: onSwap,
    save: save,
    syncFromAccount: syncFromAccount,
    csrf: csrf,
    state: function () {
      return state;
    },
    reset: function () {
      if (state) {
        document.removeEventListener("change", onChange);
        document.removeEventListener("click", onClick);
        document.removeEventListener("toggle", onToggle, true);
        document.removeEventListener("htmx:after:swap", onSwap);
        state.root.removeAttribute("data-nftgroups-bound");
      }
      state = null;
    },
  };
})();
