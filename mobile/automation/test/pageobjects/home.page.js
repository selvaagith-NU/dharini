// Page Object for the Home screen (the screen with the bottom tab bar).
//
// Each tab's accessibility label has two lines, for example "Home\nTab 1 of 5",
// so we match on the stable second line ("Tab 1 of 5") instead of the exact text.
const tab = (n) => $(`android=new UiSelector().descriptionContains("Tab ${n} of 5")`);

class HomePage {
  get homeTab() {
    return tab(1);
  }
  get visitsTab() {
    return tab(2);
  }
  get sitesTab() {
    return tab(3);
  }
  get teamTab() {
    return tab(4);
  }
  get profileTab() {
    return tab(5);
  }
  get addVisitButton() {
    return $('~Add Visit');
  }
}

export default new HomePage();
